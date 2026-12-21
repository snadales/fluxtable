'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { GridViewConfig, SavedGridView } from '@/lib/grid-view-config';

export function useSavedGridViews(
  tableId: string,
  apply: (view: SavedGridView | null) => void,
) {
  const [state, setState] = useState<{ tableId: string; views: SavedGridView[] }>({ tableId: '', views: [] });
  const [status, setStatus] = useState('');
  const [selectedId, setSelectedId] = useState('');
  const [saving, setSaving] = useState(false);
  const activeRequest = useRef<AbortController | null>(null);
  const storageKey = `fluxtable:grid-view:${tableId}`;
  const endpoint = `/api/database/views/table/${encodeURIComponent(tableId)}`;

  const select = useCallback((view: SavedGridView | null) => {
    setSelectedId(view?.id ?? '');
    try {
      if (view) localStorage.setItem(storageKey, view.id);
      else localStorage.removeItem(storageKey);
    } catch {
      // La vista sigue guardada en el servidor aunque el navegador bloquee el almacenamiento.
    }
    apply(view);
  }, [apply, storageKey]);

  useEffect(() => {
    const request = new AbortController();
    activeRequest.current = request;
    setState({ tableId: '', views: [] });
    setSelectedId('');
    setStatus('');
    setSaving(false);
    apply(null);

    async function load() {
      try {
        const response = await fetch(endpoint, { signal: request.signal, cache: 'no-store' });
        if (!response.ok) throw new Error('No se pudieron cargar las vistas guardadas.');
        const views: SavedGridView[] = await response.json();
        if (request.signal.aborted) return;
        setState({ tableId, views });
        let savedId: string | null = null;
        try {
          savedId = localStorage.getItem(storageKey);
        } catch {
          // El listado sigue disponible para la selección manual.
        }
        const saved = views.find((view) => view.id === savedId);
        if (saved) select(saved);
      } catch {
        if (!request.signal.aborted) {
          setState({ tableId, views: [] });
          setStatus('No se pudieron cargar las vistas guardadas.');
        }
      }
    }

    void load();
    return () => request.abort();
  }, [apply, endpoint, select, storageKey, tableId]);

  async function save(name: string, config: GridViewConfig, id?: string) {
    const request = activeRequest.current;
    if (!request || request.signal.aborted || saving) return false;
    setSaving(true);
    setStatus('');
    try {
      const response = await fetch(id ? `${endpoint}/${encodeURIComponent(id)}` : endpoint, {
        method: id ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, config }),
        signal: request.signal,
      });
      if (!response.ok) {
        const problem = await response.json().catch(() => null);
        throw new Error(problem?.message || problem?.error || 'No se pudo guardar la vista.');
      }
      const newView: SavedGridView = await response.json();
      if (request.signal.aborted) return false;
      setState((previous) => {
        const views = previous.tableId === tableId ? previous.views : [];
        return { tableId, views: [...views.filter((view) => view.id !== newView.id), newView] };
      });
      select(newView);
      return true;
    } catch (error) {
      if (!request.signal.aborted) setStatus(error instanceof Error ? error.message : 'No se pudo guardar la vista.');
      return false;
    } finally {
      if (!request.signal.aborted) setSaving(false);
    }
  }

  const views = state.tableId === tableId ? state.views : [];
  return { views, loaded: state.tableId === tableId, selected: views.find((view) => view.id === selectedId), status, saving, select, save };
}
