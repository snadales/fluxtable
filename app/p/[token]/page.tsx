import React from 'react';
import { notFound } from 'next/navigation';
import { readView, type Cell } from '@/lib/public/read';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Vista pública · FluxTable', robots: { index: false, follow: false } };

function Value({ cell }: { cell: Cell }) {
  if (typeof cell === 'string') return cell || '—';
  return cell.length ? cell.map(file => (
    <a className="flex min-h-11 items-center font-semibold text-accent underline" key={file.url}
      href={file.url} rel="noreferrer">{file.name}</a>
  )) : '—';
}

type Props = {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ q?: string; page?: string }>;
};

export default async function PublicPage({ params, searchParams }: Props) {
  const { token } = await params;
  const query = await searchParams;
  const q = typeof query.q === 'string' ? query.q : '';
  const result = await readView(token, q);
  if (result.status === 429) return <main className="p-8">Demasiadas solicitudes. Inténtalo en un minuto.</main>;
  if (result.status !== 200) notFound();
  const { name, rows, columns, allowExport, showSearch, truncated } = result.data;
  const pages = Math.ceil(rows.length / 50);
  const page = Math.max(1, Math.min(pages, Math.floor(Number(query.page)) || 1));
  const current = rows.slice((page - 1) * 50, page * 50);
  const search = encodeURIComponent(q);
  return (
    <main className="mx-auto max-w-screen-2xl space-y-5 px-4 py-6 text-sm md:p-10 [overflow-wrap:anywhere]">
      <header className="space-y-3">
        <p className="label">FluxTable · Solo lectura</p>
        <h1 className="h1">{name}</h1>
        <p className="rounded-lg bg-accent-tint p-3 text-accent-strong">Esta vista es pública: cualquiera con el enlace puede verla.</p>
      </header>
      <div className="flex flex-wrap items-center gap-3">
        {showSearch && <form method="get" role="search" className="flex min-w-0 gap-2">
          <input type="search" aria-label="Buscar en la vista" name="q" defaultValue={q} maxLength={2000}
            placeholder="Buscar en la vista" className="min-w-0 rounded-lg border border-line-control bg-surface px-3" />
          <button className="min-h-11 rounded-lg bg-accent px-4 font-semibold text-on-accent">Buscar</button>
        </form>}
        <span className="text-ink-2">{rows.length === 1 ? '1 registro' : rows.length + ' registros'}</span>
        {allowExport && <a className="ml-auto flex min-h-11 items-center font-semibold text-accent underline"
          href={`/api/public/views/${token}?format=csv&q=${search}`} download>Descargar CSV</a>}
      </div>
      {truncated && <p>La vista y el CSV se limitan a los primeros 5.000 registros de la tabla antes de filtrar.</p>}
      {!rows.length ? <p>No hay registros que mostrar.</p> : <>
        <div className="hidden overflow-x-auto rounded-xl border border-line bg-surface md:block">
          <table className="w-full text-left">
            <caption className="sr-only">{name}</caption>
            <thead className="bg-surface-sunken"><tr>{columns.map((col, i) =>
              <th className="min-w-40 px-4 py-3" scope="col" key={i}>{col}</th>)}</tr></thead>
            <tbody>{current.map((row, i) => <tr key={i} className="border-t border-line">
              {row.map((cell, j) => <td className="whitespace-pre-wrap px-4 py-3" key={j}><Value cell={cell} /></td>)}
            </tr>)}</tbody>
          </table>
        </div>
        <ul className="grid gap-3 md:hidden">{current.map((row, i) =>
          <li key={i} className="rounded-xl border border-line bg-surface p-4">
            <dl className="grid gap-3">{row.map((cell, j) => <div key={j}>
              <dt className="text-xs text-ink-2">{columns[j]}</dt>
              <dd className="whitespace-pre-wrap font-medium"><Value cell={cell} /></dd>
            </div>)}</dl>
          </li>)}</ul>
        {pages > 1 && <nav className="flex items-center justify-center gap-4 [&>a]:py-4 [&>a]:text-accent" aria-label="Páginas">
          {page > 1 && <a href={`?q=${search}&page=${page - 1}`}>Anterior</a>}
          <span>Página {page} de {pages}</span>
          {page < pages && <a href={`?q=${search}&page=${page + 1}`}>Siguiente</a>}
        </nav>}
      </>}
    </main>
  );
}
