'use client';

import { useEffect, useRef, useState } from 'react';

type Options = { allowExport: boolean; allowAttachments: boolean; showSearch: boolean };
type Selection = { id: string; revision: string };
type Link = {
  id: string; createdAt: string; expiresAt: string | null; hits: number;
  csvDownloads?: number; attachmentDownloads?: number;
  settings: (Options & { fieldIds: string[] }) | { cards: Selection[] };
};
type Catalog = { links: Link[] } & ({
  cards: (Selection & { name: string; table: string })[]; excluded: number;
} | {
  updatedAt: string; fields: { id: string; name: string; type: string }[];
  attachmentsReady: boolean;
});
type Props = { id: string; name: string; modified?: boolean; dashboard?: boolean };

export function PublicLinks(props: Props) {
  const [open, setOpen] = useState(false);
  return <>
    <button onClick={() => setOpen(true)} className="font-semibold text-accent">Enlaces públicos</button>
    {open && <LinkDialog {...props} close={() => setOpen(false)} />}
  </>;
}

function LinkDialog({ id, name, modified, dashboard, close }: Props & { close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const endpoint = (dashboard ? '/api/bi/dashboards/' : '/api/database/views/') + id + '/public';
  const [catalog, setCatalog] = useState<Catalog>();
  const [selected, setSelected] = useState<string[]>([]);
  const [days, setDays] = useState('');
  const [options, setOptions] = useState<Options>({ allowExport: true, allowAttachments: true, showSearch: true });
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  useEffect(() => {
    const request = new AbortController();
    dialog.current?.showModal();
    fetch(endpoint, { cache: 'no-store', signal: request.signal }).then(async res => {
      if (!res.ok) throw new Error();
      const data: Catalog = await res.json();
      setCatalog(data);
      if ('fields' in data) {
        setSelected(data.fields.map(f => f.id));
        setOptions(prev => ({ ...prev, allowAttachments: data.attachmentsReady }));
      }
    }).catch(() => {
      if (!request.signal.aborted) setMessage('No se pudieron cargar los enlaces.');
    });
    return () => request.abort();
  }, [endpoint]);

  async function change(method: 'POST' | 'DELETE', linkId?: string) {
    if (!catalog || busy) return;
    if (linkId && !window.confirm(method === 'DELETE'
      ? '¿Revocar este enlace de inmediato?' : '¿Generar una URL nueva? La anterior dejará de funcionar.')) return;
    setBusy(true);
    setUrl('');
    setMessage('');
    try {
      const selection = 'cards' in catalog
        ? { cards: catalog.cards.filter(c => selected.includes(c.id)).map(({ id, revision }) => ({ id, revision })) }
        : { ...options, updatedAt: catalog.updatedAt, fieldIds: selected };
      const res = await fetch(endpoint, {
        method, headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(linkId ? { linkId } : {
          ...selection, expiresInDays: Number(days) || null,
        }),
      });
      const links = catalog.links.filter(link => link.id !== linkId);
      if (res.status === 204) {
        setCatalog({ ...catalog, links });
        setMessage('Enlace revocado.');
        return;
      }
      const result = await res.json();
      if (!res.ok) {
        setMessage(result.message ?? result.error ?? 'No se pudo modificar el enlace.');
        return;
      }
      setCatalog({ ...catalog, links: [result.link, ...links] });
      setUrl(new URL(result.url, window.location.origin).href);
    } catch {
      setMessage('No se pudo verificar el cambio. Vuelve a abrir el diálogo para comprobarlo.');
    } finally {
      setBusy(false);
    }
  }

  const items = catalog && ('cards' in catalog ? catalog.cards : catalog.fields);
  return (
    <dialog ref={dialog} aria-labelledby="public-title" onClose={close}
      onKeyDown={event => event.stopPropagation()}
      className="max-h-[90dvh] w-[min(34rem,94vw)] rounded-2xl bg-surface p-5 text-left text-sm text-ink shadow-xl backdrop:bg-black/40 [&_button]:min-h-11 [&_button]:px-2 [&_button:disabled]:opacity-50">
      <header className="flex items-center justify-between gap-2">
        <h2 id="public-title" className="h3 break-words">Enlaces públicos · {name}</h2>
        <button onClick={() => dialog.current?.close()} className="text-accent">Cerrar</button>
      </header>
      <p className="py-2">{dashboard
        ? 'Cualquiera con el enlace podrá ver los resultados y sus actualizaciones. Solo se aplican los filtros guardados en cada tarjeta. El rango de fechas y los filtros temporales del dashboard quedan fuera.'
        : 'Cualquiera con el enlace podrá leer la vista guardada y sus cambios futuros.'}</p>
      {modified && <p className="rounded-lg bg-warn-tint p-2">Los cambios del borrador no se publican. Guárdalos antes de compartir.</p>}
      {!catalog && !message && <p>Cargando enlaces…</p>}
      {catalog && items && <fieldset disabled={busy}>
        {'cards' in catalog && <p className="footnote">
          Elige hasta 100 tarjetas locales (local_baserow). Si cambia la consulta, la tarjeta dejará de mostrarse.
          {catalog.excluded > 0 && ' Tarjetas excluidas por su fuente o configuración: ' + catalog.excluded + '.'}
        </p>}
        <details open={dashboard} className="my-2 rounded-lg border border-line px-3">
          <summary className="cursor-pointer py-3 font-semibold">{dashboard ? 'Tarjetas y tablas' : 'Columnas visibles'} ({selected.length} de {items.length})</summary>
          <div className="max-h-44 overflow-y-auto">
            {items.map(f => <label className="flex min-h-11 items-center gap-2" key={f.id}>
              <input type="checkbox" checked={selected.includes(f.id)}
                disabled={dashboard && selected.length >= 100 && !selected.includes(f.id)}
                onChange={e => setSelected(e.target.checked ? [...selected, f.id] : selected.filter(key => key !== f.id))} />
              <span>{f.name}{'table' in f && <span className="block text-xs text-ink-2">{f.table}</span>}</span>
            </label>)}
          </div>
        </details>
        {!dashboard && <p className="footnote">Revisa las fórmulas y los valores calculados. Pueden revelar datos de columnas ocultas.</p>}
        <label className="flex min-h-11 items-center justify-between">Caducidad
          <select className="min-h-11 rounded border border-line-control bg-surface px-2" value={days} onChange={e => setDays(e.target.value)}>
            <option value="">Nunca</option>
            {[7, 30, 90].map(n => <option key={n} value={n}>{n} días</option>)}
          </select>
        </label>
        {'fields' in catalog && (['allowExport', 'showSearch', 'allowAttachments'] as const).map(key =>
          <label key={key} className="flex min-h-11 items-center gap-2">
            <input type="checkbox" checked={options[key]} disabled={key === 'allowAttachments' && !catalog.attachmentsReady}
              onChange={e => setOptions({ ...options, [key]: e.target.checked })} />
            {{ allowExport: 'Permitir exportar CSV', showSearch: 'Permitir búsqueda', allowAttachments: 'Mostrar adjuntos' }[key]}
          </label>)}
        {'fields' in catalog && !catalog.attachmentsReady && <p className="footnote">Para incluir adjuntos, configura un dominio de descarga independiente.</p>}
        <button className="my-2 w-full rounded-lg bg-accent font-semibold text-on-accent" disabled={!selected.length || modified}
          onClick={() => change('POST')}>Crear enlace público</button>
        {url && <div className="space-y-2 rounded-lg bg-accent-tint p-3">
          <p>Copia la URL ahora. Solo se muestra una vez.</p>
          <div className="flex gap-2">
            <input className="min-w-0 flex-1 rounded bg-surface p-2" aria-label="Enlace público" readOnly value={url} onFocus={e => e.target.select()} />
            <button className="font-semibold text-accent" onClick={async () => {
              try { await navigator.clipboard.writeText(url); setMessage('Enlace copiado.'); }
              catch { setMessage('Selecciona la URL para copiarla manualmente.'); }
            }}>Copiar</button>
          </div>
        </div>}
        <h3 className="mt-4 font-bold">Enlaces activos ({catalog.links.length})</h3>
        {catalog.links.map(link => <div key={link.id} className="mt-2 border-t border-line pt-2">
          <p>{new Date(link.createdAt).toLocaleString('es-CL')} · {link.expiresAt
            ? 'Caduca el ' + new Date(link.expiresAt).toLocaleDateString('es-CL') : 'Sin caducidad'}</p>
          <LinkSummary link={link} catalog={catalog} />
          <button className="text-accent" onClick={() => change('POST', link.id)}>Regenerar</button>
          <button className="text-error" onClick={() => change('DELETE', link.id)}>Revocar</button>
        </div>)}
      </fieldset>}
      <p className="sticky bottom-0 bg-surface font-semibold" role="status">{message}</p>
    </dialog>
  );
}

function LinkSummary({ link, catalog }: { link: Link; catalog: Catalog }) {
  const { settings } = link;
  if ('cards' in settings && 'cards' in catalog) {
    const active = settings.cards.map(c => catalog.cards.find(a => a.id === c.id && a.revision === c.revision));
    return <p className="footnote">{link.hits} solicitudes · {active.map(c => c?.name ?? 'Tarjeta no disponible').join(', ')}</p>;
  }
  if ('fieldIds' in settings && 'fields' in catalog) return <>
    <p className="footnote">{link.hits} solicitudes · {settings.allowExport ? link.csvDownloads + ' CSV' : 'Sin CSV'}
      {' · '}{settings.allowAttachments ? link.attachmentDownloads + ' adjuntos' : 'Sin adjuntos'}</p>
    <p className="footnote">{catalog.fields.filter(f => settings.fieldIds.includes(f.id)).map(f => f.name).join(', ')}</p>
  </>;
  return null;
}
