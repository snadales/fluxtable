'use client';

import { useEffect, useRef, useState } from 'react';

type Options = { allowExport: boolean; allowAttachments: boolean; showSearch: boolean };
type Link = {
  id: string; createdAt: string; expiresAt: string | null; hits: number;
  csvDownloads: number; attachmentDownloads: number; settings: Options & { fieldIds: string[] };
};
type Catalog = {
  updatedAt: string; fields: { id: string; name: string; type: string }[];
  links: Link[]; attachmentsReady: boolean;
};
type Props = { id: string; name: string; modified: boolean };

export function PublicLinks({ id, name, modified }: Props) {
  const [open, setOpen] = useState(false);
  return <>
    <button onClick={() => setOpen(true)} className="font-semibold text-accent">Enlaces públicos</button>
    {open && <LinkDialog id={id} name={name} modified={modified} close={() => setOpen(false)} />}
  </>;
}

function LinkDialog({ id, name, modified, close }: Props & { close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const endpoint = '/api/database/views/' + id + '/public';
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
      setSelected(data.fields.map(f => f.id));
      setOptions(prev => ({ ...prev, allowAttachments: data.attachmentsReady }));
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
      const res = await fetch(endpoint, {
        method, headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(linkId ? { linkId } : {
          ...options, updatedAt: catalog.updatedAt, fieldIds: selected, expiresInDays: Number(days) || null,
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

  return (
    <dialog ref={dialog} aria-labelledby="public-title" onClose={close}
      onKeyDown={event => event.stopPropagation()}
      className="max-h-[90dvh] w-[min(34rem,94vw)] rounded-2xl bg-surface p-5 text-left text-sm text-ink shadow-xl backdrop:bg-black/40 [&_button]:min-h-11 [&_button]:px-2 [&_button:disabled]:opacity-50">
      <header className="flex items-center justify-between gap-2">
        <h2 id="public-title" className="h3 break-words">Enlaces públicos · {name}</h2>
        <button onClick={() => dialog.current?.close()} className="text-accent">Cerrar</button>
      </header>
      <p className="py-2">Cualquiera con el enlace podrá leer la vista guardada y sus cambios futuros.</p>
      {modified && <p className="rounded-lg bg-warn-tint p-2">Los cambios del borrador no se publican. Guárdalos antes de compartir.</p>}
      {!catalog && !message && <p>Cargando enlaces…</p>}
      {catalog && <fieldset disabled={busy}>
        <details className="my-2 rounded-lg border border-line px-3">
          <summary className="cursor-pointer py-3 font-semibold">Columnas visibles ({selected.length} de {catalog.fields.length})</summary>
          <div className="max-h-44 overflow-y-auto">
            {catalog.fields.map(f => <label className="flex min-h-11 items-center gap-2" key={f.id}>
              <input type="checkbox" checked={selected.includes(f.id)}
                onChange={e => setSelected(e.target.checked ? [...selected, f.id] : selected.filter(key => key !== f.id))} />
              {f.name}
            </label>)}
          </div>
        </details>
        <p className="footnote">Revisa las fórmulas y los valores calculados. Pueden revelar datos de columnas ocultas.</p>
        <label className="flex min-h-11 items-center justify-between">Caducidad
          <select className="min-h-11 rounded border border-line-control bg-surface px-2" value={days} onChange={e => setDays(e.target.value)}>
            <option value="">Nunca</option>
            {[7, 30, 90].map(n => <option key={n} value={n}>{n} días</option>)}
          </select>
        </label>
        {(['allowExport', 'showSearch', 'allowAttachments'] as const).map(key =>
          <label key={key} className="flex min-h-11 items-center gap-2">
            <input type="checkbox" checked={options[key]} disabled={key === 'allowAttachments' && !catalog.attachmentsReady}
              onChange={e => setOptions({ ...options, [key]: e.target.checked })} />
            {{ allowExport: 'Permitir exportar CSV', showSearch: 'Permitir búsqueda', allowAttachments: 'Mostrar adjuntos' }[key]}
          </label>)}
        {!catalog.attachmentsReady && <p className="footnote">Para incluir adjuntos, configura un dominio de descarga independiente.</p>}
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
          <p className="footnote">{link.hits} solicitudes · {link.settings.allowExport ? link.csvDownloads + ' CSV' : 'Sin CSV'}
            {' · '}{link.settings.allowAttachments ? link.attachmentDownloads + ' adjuntos' : 'Sin adjuntos'}</p>
          <p className="footnote">{catalog.fields.filter(f => link.settings.fieldIds.includes(f.id)).map(f => f.name).join(', ')}</p>
          <button className="text-accent" onClick={() => change('POST', link.id)}>Regenerar</button>
          <button className="text-error" onClick={() => change('DELETE', link.id)}>Revocar</button>
        </div>)}
      </fieldset>}
      <p className="sticky bottom-0 bg-surface font-semibold" role="status">{message}</p>
    </dialog>
  );
}
