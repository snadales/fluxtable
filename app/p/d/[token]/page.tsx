import React from 'react';
import { notFound } from 'next/navigation';
import { readDashboard } from '@/lib/public/dashboard';
import { PublicCard } from './public-card';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Dashboard público · FluxTable', robots: { index: false, follow: false } };

type Props = { params: Promise<{ token: string }>; searchParams: Promise<{ page?: string }> };

export default async function PublicDashboard({ params, searchParams }: Props) {
  const { token } = await params;
  const result = await readDashboard(token);
  if (result.status === 429) return <main className="p-8">Demasiadas solicitudes. Inténtalo en un minuto.</main>;
  if (result.status !== 200) notFound();
  const { name, cards } = result.data;
  const pages = Math.ceil(cards.length / 8);
  const page = Math.max(1, Math.min(pages, Math.floor(Number((await searchParams).page)) || 1));
  return <main className="mx-auto max-w-screen-xl space-y-5 px-4 py-6 text-sm md:p-10 [overflow-wrap:anywhere]">
    <header className="space-y-3">
      <p className="label">FluxTable · Solo lectura</p>
      <h1 className="h1">{name}</h1>
      <p className="rounded-lg bg-accent-tint p-3 text-accent-strong">
        Este dashboard es público. Cualquiera con el enlace puede verlo.
      </p>
    </header>
    <div className="grid gap-4 md:grid-cols-2">
      {cards.slice((page - 1) * 8, page * 8).map(card =>
        <PublicCard key={card.id} name={card.name} chartType={card.chartType}
          endpoint={`/api/public/d/${token}/cards/${card.id}`} />)}
    </div>
    {pages > 1 && <nav aria-label="Páginas" className="flex items-center justify-center gap-4 [&>a]:py-4 [&>a]:text-accent">
      {page > 1 && <a href={`?page=${page - 1}`}>Anterior</a>}
      <span>Página {page} de {pages}</span>
      {page < pages && <a href={`?page=${page + 1}`}>Siguiente</a>}
    </nav>}
  </main>;
}
