'use client';

import { PublicLinks } from '../public-links';
import { useState } from 'react';
import type { useSavedGridViews } from './use-saved-grid-views';

type Props = {
  grid: ReturnType<typeof useSavedGridViews>;
  canEdit: boolean;
  menu?: boolean;
  canPublish?: boolean;
  close: () => void;
};

function editedAt(date: string) {
  const minutes = Math.max(0, Math.floor((Date.now() - Date.parse(date)) / 60000));
  if (minutes < 1) return 'ahora';
  if (minutes < 60) return 'hace ' + minutes + ' min';
  if (minutes < 1440) return 'hace ' + Math.floor(minutes / 60) + ' h';
  return 'el ' + new Date(date).toLocaleDateString('es-CL');
}

export function ViewActions({ grid, canEdit, canPublish, menu, close }: Props) {
  const { selected: view, saving, conflict, latest } = grid;
  const [compare, setCompare] = useState(false);
  const personal = view?.scope === 'personal';
  const writable = view && (personal || canEdit);
  const editable = writable && !view.isLocked && !conflict;
  const group = grid.views.filter(v => v.scope === view?.scope);
  const index = group.findIndex(v => v.id === view?.id);
  function move(offset: number) {
    const ids = group.map(v => v.id);
    ids.splice(index + offset, 0, ids.splice(index, 1)[0]);
    void grid.reorder(ids);
    close();
  }
  function create(scope: 'shared' | 'personal', duplicate = false) {
    const name = window.prompt(scope === 'shared' ? 'Nombre de la vista compartida' : 'Nombre de la vista personal',
      view ? (view.name + ' (copia)').slice(0, 100) : '')?.trim();
    if (!name) return;
    if (duplicate) void grid.duplicate(name, scope);
    else void grid.create(name, scope);
    close();
  }
  if (!grid.loaded || (!menu && !grid.modified && !conflict)) return null;
  const saveAs = <>
    {canEdit && <button onClick={() => create('shared')} className="font-semibold text-accent">
      {view ? 'Guardar como nueva' : 'Guardar como vista'}
    </button>}
    <button onClick={() => create('personal')}>Guardar como personal</button>
  </>;
  if (!menu) return (
    <fieldset disabled={saving} className="flex min-w-0 shrink-0 flex-wrap items-center gap-x-4 border-b border-line bg-surface px-4 text-xs text-ink [&>button]:min-h-11">
      <span role="status">{conflict ? 'Otra persona cambió esta vista' : 'Vista modificada'}</span>
      {conflict && <button className="font-semibold text-accent" onClick={() => setCompare(!compare)}>Ver cambios</button>}
      {editable && <button className="font-semibold text-accent" onClick={grid.save}>Guardar</button>}
      {saveAs}
      <button onClick={grid.discard}>{conflict ? 'Descartar y cargar versión actual' : 'Descartar'}</button>
      {conflict && compare && latest && <div className="basis-full pb-3">
        <strong>{latest.name} · {latest.editorName ?? 'Equipo'} · {editedAt(latest.updatedAt)}</strong>
        <p>Versión guardada · {latest.config.filters.conditions.map(f => f.fieldId + ' ' + f.value).join(', ') || 'Sin filtros'}
          {' · '}Búsqueda «{latest.config.search ?? ''}» · Orden {latest.config.sorts.map(s => s.fieldId).join(', ') || 'original'}
          {' · '}Campos ocultos {latest.config.hiddenFieldIds.join(', ') || 'ninguno'}</p>
      </div>}
    </fieldset>
  );
  return (
    <fieldset disabled={saving} className="grid border-y border-line p-2 text-ink [&>button]:rounded [&>button]:p-2 [&>button]:text-left [&>button:hover]:bg-surface-sunken">
      {view && <p className="p-2 text-ink-3">
        {personal ? 'Personal' : 'Compartida'}{view.isDefault && ' · Predeterminada'}{view.isLocked && ' · Bloqueada'}
        {view.updatedAt && <span className="block">Editada por {view.editorName ?? 'el equipo'} {editedAt(view.updatedAt)}</span>}
      </p>}
      {saveAs}
      {view && !personal && canEdit && canPublish && <PublicLinks key={view.id} id={view.id} name={view.name} modified={grid.modified || conflict} />}
      {view && <>
        <button onClick={() => create(personal || !canEdit ? 'personal' : 'shared', true)}>Duplicar vista guardada</button>
        {editable && <button onClick={() => {
          const name = window.prompt('Nuevo nombre', view.name)?.trim();
          if (name) void grid.patch({ name });
          close();
        }}>Cambiar nombre</button>}
        {editable && !personal && !view.isDefault &&
          <button onClick={() => { void grid.patch({ isDefault: true }); close(); }}>Usar como predeterminada</button>}
        {canEdit && !personal && !conflict && <button onClick={() => {
          void grid.patch({ isLocked: !view.isLocked });
          close();
        }}>{view.isLocked ? 'Desbloquear vista' : 'Bloquear vista'}</button>}
        {writable && index > 0 && <button onClick={() => move(-1)}>Mover a la izquierda</button>}
        {writable && index < group.length - 1 && <button onClick={() => move(1)}>Mover a la derecha</button>}
        {editable && <button className="text-red-600" onClick={() => {
          if (window.confirm('¿Eliminar la vista «' + view.name + '»?')) {
            void grid.remove();
            close();
          }
        }}>Eliminar vista</button>}
      </>}
    </fieldset>
  );
}
