'use client';

import { useEffect, useRef, useState } from 'react';
import { useDashboardStore } from '@/lib/bi/state/dashboard-store';

type Item = { id: string; legacyId?: number | null; name: string };

export function QuickNavigation({ tables, openTable, openDashboard }: {
  tables: Item[];
  openTable: (id: string, name: string) => void;
  openDashboard: (id: string) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [query, setQuery] = useState('');
  const dashboards = useDashboardStore(s => s.dashboards);
  useEffect(() => {
    function shortcut(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setQuery('');
        dialog.current?.showModal();
        void useDashboardStore.getState().fetchDashboardsAndFolders();
      }
    }
    window.addEventListener('keydown', shortcut);
    return () => window.removeEventListener('keydown', shortcut);
  }, []);

  const results = [
    ...tables.map(t => ({ label: 'Tabla · ' + t.name, id: 't' + t.id, open: () => openTable(String(t.legacyId ?? t.id), t.name) })),
    ...dashboards.map(d => ({ label: 'Dashboard · ' + d.name, id: 'd' + d.id, open: () => openDashboard(d.id) })),
  ].filter(item => item.label.toLowerCase().includes(query.toLowerCase()));
  return (
    <dialog ref={dialog} aria-label="Ir a tabla o dashboard" className="m-auto w-96 max-h-[70vh] rounded-xl bg-surface p-4 text-sm text-ink shadow-xl backdrop:bg-black/40">
      <form method="dialog">
        <input autoFocus type="search" className="w-full rounded border border-line bg-surface p-3"
          aria-label="Buscar tabla o dashboard" placeholder="Buscar tabla o dashboard" value={query}
          onChange={event => setQuery(event.target.value)} />
        {results.map(item => <button key={item.id} onClick={item.open}
          className="block w-full rounded p-3 text-left hover:bg-surface-sunken">{item.label}</button>)}
        {!results.length && <p className="p-3">Sin coincidencias</p>}
        <button className="p-3 text-accent">Cerrar</button>
      </form>
    </dialog>
  );
}
