'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { emptyConfig, gridViewConfig, normalizeConfig, type GridViewConfig, type SavedGridView } from '@/lib/grid-view-config';
import { mapViewFields } from '@/lib/grid-query';
import type { ColumnDef } from './data-grid';

type View = SavedGridView;
type Scope = View['scope'];
type Layout = { type: View['type']; config: GridViewConfig };
type Catalog = { table: string; views: View[]; user: string };
const blank: Catalog = { table: '', views: [], user: '' };

function decode(view: View, columns: ColumnDef[]): View {
  return { ...view, type: ['kanban', 'calendar', 'form'].includes(view.type) ? view.type : 'grid', scope: view.scope ?? 'shared',
    config: mapViewFields(normalizeConfig(gridViewConfig.parse(view.config)), columns) };
}

function draftKey(view: View | null, table: string) {
  return 'view:' + (view?.id ?? 'grid:' + table) + ':draft';
}

function readDraft(view: View | null, catalog: Catalog, columns: ColumnDef[]) {
  if (!catalog.user) return;
  try {
    const raw = localStorage.getItem(draftKey(view, catalog.table));
    if (!raw) return;
    const data = JSON.parse(raw);
    if (data.user !== catalog.user || !['grid', 'calendar', 'kanban', 'form'].includes(data.type)) return;
    const config = mapViewFields(normalizeConfig(gridViewConfig.parse(data.config)), columns);
    return { config, type: data.type, version: data.version };
  } catch {
    return;
  }
}

export function useSavedGridViews(
  table: string, columns: ColumnDef[], current: Layout, enabled: boolean,
  apply: (view: View | null, layout: Layout) => void,
) {
  const [catalog, setCatalog] = useState(blank);
  const [selected, setSelected] = useState<View | null>(null);
  const [status, setStatus] = useState('');
  const [saving, setSaving] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [version, setVersion] = useState('');
  const active = useRef<AbortController | null>(null);
  const fields = useRef(columns);
  fields.current = columns;
  const endpoint = '/api/database/views/table/' + encodeURIComponent(table);
  const loaded = !!table && catalog.table === table;
  const views = loaded ? [...catalog.views].sort((a, b) => Number(a.scope === 'personal') - Number(b.scope === 'personal')) : [];
  const baseline = selected?.config ?? emptyConfig;
  const modified = current.type !== (selected?.type ?? 'grid') ||
    JSON.stringify(current.config) !== JSON.stringify(baseline);

  const select = useCallback((view: View | null, data = catalog, discard = false) => {
    const draft = discard ? undefined : readDraft(view, data, fields.current);
    setSelected(view);
    setStatus(view?.invalidConfig ? 'Configuración inválida. Se abrió la vista sin filtros.' : '');
    setConflict(!!draft && draft.version !== (view?.updatedAt ?? ''));
    setVersion(draft?.version ?? view?.updatedAt ?? '');
    apply(view, draft ?? view ?? { config: emptyConfig, type: 'grid' });
  }, [apply, catalog]);

  const fetchCatalog = useCallback(async (signal: AbortSignal) => {
    const response = await fetch(endpoint, { signal, cache: 'no-store' });
    if (!response.ok) throw new Error('No se pudieron cargar las vistas.');
    const rows: View[] = await response.json();
    return { table, user: response.headers.get('X-View-User') ?? '',
      views: rows.map(row => decode(row, fields.current)) };
  }, [endpoint, table]);

  const choose = useRef(select);
  choose.current = select;
  useEffect(() => {
    if (!table) return;
    const request = new AbortController();
    active.current = request;
    setCatalog(blank);
    setSaving(false);
    setSelected(null);
    void fetchCatalog(request.signal).then(data => {
      if (request.signal.aborted) return;
      setCatalog(data);
      choose.current(data.views.find(v => v.isDefault) ?? null, data);
    }).catch(() => {
      if (request.signal.aborted) return;
      setCatalog({ ...blank, table });
      choose.current(null, blank);
      setStatus('No se pudieron cargar las vistas.');
    });
    return () => request.abort();
  }, [table, fetchCatalog]);

  const key = draftKey(selected, table);
  const serialized = JSON.stringify({ user: catalog.user, version, type: current.type,
    config: mapViewFields(current.config, columns, true) });
  useEffect(() => {
    if (!loaded || !catalog.user || !enabled) return;
    try {
      if (modified) localStorage.setItem(key, serialized);
      else localStorage.removeItem(key);
    } catch {
      if (modified) setStatus('El navegador no pudo conservar el borrador local.');
    }
  }, [loaded, enabled, modified, catalog.user, key, serialized]);

  const refresh = useCallback(async (signal: AbortSignal) => {
    const data = await fetchCatalog(signal);
    if (signal.aborted || data.user !== catalog.user) return;
    const latest = data.views.find(v => v.id === selected?.id);
    setCatalog(data);
    if (selected && !latest) {
      select(data.views.find(v => v.isDefault) ?? null, data);
      setStatus('Vista no disponible. Se abrió la vista predeterminada.');
    } else if (latest && latest.updatedAt !== selected?.updatedAt) {
      setConflict(true);
    } else if (latest && latest.isDefault !== selected?.isDefault) {
      setSelected(latest);
    }
  }, [catalog.user, fetchCatalog, select, selected]);

  useEffect(() => {
    if (!loaded || saving || !selected) return;
    const controller = new AbortController();
    const check = () => {
      if (!document.hidden) void refresh(controller.signal).catch(() => {});
    };
    window.addEventListener('focus', check);
    const timer = setInterval(check, 30000);
    return () => {
      controller.abort();
      clearInterval(timer);
      window.removeEventListener('focus', check);
    };
  }, [loaded, saving, selected, refresh]);

  async function mutate(method: string, url: string, body?: object) {
    const signal = active.current?.signal;
    if (!loaded || !signal || signal.aborted || saving) return;
    setSaving(true);
    setStatus('');
    try {
      const response = await fetch(url, {
        method, signal, body: JSON.stringify(body),
        headers: { 'Content-Type': 'application/json', ...(version ? { 'If-Match': '"' + version + '"' } : {}) },
      });
      if (signal.aborted) return;
      if (response.status === 409 || response.status === 404) {
        await refresh(signal);
        if (response.status === 409 && url.endsWith('/reorder')) setStatus('Cambió el orden. Inténtalo de nuevo.');
        return;
      }
      if (!response.ok) {
        const problem = await response.json().catch(() => null);
        throw new Error(problem?.message || problem?.error || 'No se pudo guardar la vista.');
      }
      if (response.status === 204) {
        await refresh(signal);
        if (method === 'DELETE') {
          setStatus('Vista eliminada.');
          try { localStorage.removeItem(key); } catch { /* Almacenamiento deshabilitado. */ }
        }
        return;
      }
      const saved = decode(await response.json(), fields.current);
      if (signal.aborted) return;
      const next = views.map(v => saved.isDefault ? { ...v, isDefault: false } : v);
      const index = next.findIndex(v => v.id === saved.id);
      if (index < 0) next.push(saved);
      else next[index] = saved;
      setCatalog({ ...catalog, views: next });
      if (method === 'PATCH' && body && !('config' in body)) {
        setSelected(saved);
        setVersion(saved.updatedAt);
      } else {
        select(saved, catalog, true);
        if (!url.endsWith('/duplicate')) {
          try { localStorage.removeItem(key); } catch { /* Almacenamiento deshabilitado. */ }
        }
      }
    } catch (error) {
      if (!signal.aborted) setStatus(error instanceof Error ? error.message : 'Error al guardar la vista.');
    } finally {
      if (!signal.aborted) setSaving(false);
    }
  }

  const item = endpoint + '/' + selected?.id;
  const layout = { type: current.type, config: mapViewFields(current.config, columns, true) };
  return {
    views, loaded, selected, status, saving, select, modified, conflict,
    latest: views.find(v => v.id === selected?.id),
    save: () => mutate('PATCH', item, layout),
    create: (name: string, scope: Scope) => mutate('POST', endpoint, { name, scope, ...layout }),
    patch: (changes: { name?: string; isDefault?: true; isLocked?: boolean }) => mutate('PATCH', item, changes),
    remove: () => mutate('DELETE', item),
    duplicate: (name: string, scope: Scope) =>
      mutate('POST', '/api/database/views/' + selected?.id + '/duplicate', { tableId: table, name, scope }),
    reorder: (ids: string[]) => mutate('PATCH', '/api/database/views/reorder', { tableId: table, ids, scope: selected?.scope }),
    discard: () => select(views.find(v => v.id === selected?.id) ?? null, catalog, true),
  };
}
