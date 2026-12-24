'use client';

import { useEffect, useRef } from 'react';
import type { Conflict } from '@/lib/client/save-row';
import type { ColumnDef } from './data-grid';

function shown(column: ColumnDef | undefined, value: unknown): string {
  if (value === null || value === undefined || value === '') return '(vacío)';
  if (typeof value === 'boolean') return value ? 'Sí' : 'No';
  const options: { id: string; value: string }[] = column?.options?.options ?? [];
  const label = (item: unknown) => options.find((option) => option.id === item)?.value
    ?? (typeof item === 'object' ? JSON.stringify(item) : String(item));
  return Array.isArray(value) ? value.map(label).join(', ') || '(vacío)' : label(value);
}

/** Aviso de edición simultánea. Cerrar equivale a «Usar el actual». */
export function ConflictDialog({ conflict, columns, resolve }: {
  conflict: Conflict;
  columns: ColumnDef[];
  resolve: (answer: 'mine' | 'theirs') => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { if (!dialog.current?.open) dialog.current?.showModal(); }, []);
  const button = 'min-h-11 rounded-lg border border-line-control px-4 text-sm font-semibold';

  return (
    <dialog
      ref={dialog}
      aria-labelledby="conflict-title"
      onCancel={(event) => { event.preventDefault(); resolve('theirs'); }}
      className="m-auto w-[min(28rem,calc(100vw-2rem))] rounded-xl border border-line bg-surface p-5 text-ink backdrop:bg-black/40"
    >
      <h2 id="conflict-title" className="text-base font-bold">Otra persona cambió este dato</h2>
      {Object.entries(conflict.changes).map(([id, mine]) => {
        const column = columns.find((item) => item.id === id);
        return (
          <div key={id} className="mt-3 text-sm">
            <p className="font-semibold">{column?.name ?? id}</p>
            <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 break-words">
              <dt className="text-ink-2">Tu valor</dt><dd>{shown(column, mine)}</dd>
              <dt className="text-ink-2">Valor actual</dt><dd>{shown(column, conflict.current[id])}</dd>
            </dl>
          </div>
        );
      })}
      <div className="mt-5 flex flex-wrap justify-end gap-2">
        <button type="button" className={button} onClick={() => resolve('mine')}>Conservar el mío</button>
        <button type="button" autoFocus className={`${button} bg-surface-sunken`} onClick={() => resolve('theirs')}>Usar el actual</button>
      </div>
    </dialog>
  );
}
