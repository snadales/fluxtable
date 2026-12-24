'use client';

import { useEffect, useRef, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import type { ColumnDef, RowData } from '@/components/grid/data-grid';
import { recordValue } from '@/components/grid/mobile-records';
import { cardFields, kanbanLanes } from '@/lib/kanban';

interface Props {
  /** Todos los campos, para ubicar el principal y el de agrupación aunque estén ocultos. */
  columns: ColumnDef[];
  /** Campos visibles de la vista, en su orden. */
  visibleColumns: ColumnDef[];
  rows: RowData[];
  stackFieldId: string | undefined;
  canEdit: boolean;
  onOpen: (row: RowData) => void;
  onMove: (rowId: string, fieldId: string, optionId: string | null) => void;
}

const fieldText = (column: ColumnDef, value: unknown) =>
  column.type === 'rating' ? `${value} de 5` : recordValue(column, value);

export function KanbanView({ columns, visibleColumns, rows, stackFieldId, canEdit, onOpen, onMove }: Props) {
  const stack = columns.find((c) => c.id === stackFieldId && c.type === 'select')
    ?? columns.find((c) => c.type === 'select');
  const primary = columns.find((c) => c.isPrimary) ?? columns[0];
  const [menu, setMenu] = useState<string | null>(null);
  const moved = useRef<string | null>(null);
  const board = useRef<HTMLDivElement>(null);

  // La tarjeta cambia de columna: el foco la sigue.
  useEffect(() => {
    if (!moved.current) return;
    board.current?.querySelector<HTMLElement>(`[data-row="${CSS.escape(moved.current)}"] [data-move]`)?.focus();
    moved.current = null;
  }, [rows]);

  if (!stack) {
    return (
      <p className="rounded-xl border border-line bg-surface p-6 text-center text-sm text-ink-2">
        Para usar el tablero, la tabla necesita un campo de selección. Agrega uno y sus opciones serán las columnas.
      </p>
    );
  }

  const move = (rowId: string, optionId: string | null) => {
    setMenu(null);
    moved.current = rowId;
    onMove(rowId, stack.id, optionId);
  };
  const lanes = kanbanLanes(stack.id, stack.options?.options ?? [], rows);
  const targets = [...(stack.options?.options ?? []), { id: null, value: 'Sin asignar' }] as Array<{ id: string | null; value: string }>;

  return (
    <div ref={board} className="flex h-full gap-4 overflow-x-auto pb-4">
      {lanes.map((lane) => (
        <section
          key={lane.id ?? ''}
          aria-label={lane.name}
          onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; }}
          onDrop={(e) => {
            e.preventDefault();
            const rowId = e.dataTransfer.getData('text/plain');
            if (rowId && canEdit) onMove(rowId, stack.id, lane.id);
          }}
          className="flex w-72 shrink-0 flex-col rounded-2xl border border-line bg-surface p-3 shadow-2xs"
        >
          <header className="mb-3 flex items-center justify-between gap-2 px-1">
            <h3 className="min-w-0 text-sm font-bold text-ink">
              {lane.id === null ? lane.name : <Badge label={lane.name} colorId={lane.color} />}
            </h3>
            <span className="font-mono text-xs font-semibold text-ink-3">
              {lane.rows.length}<span className="sr-only"> registros</span>
            </span>
          </header>
          <ul className="flex-1 space-y-2.5 overflow-y-auto">
            {lane.rows.map((row) => {
              const title = (primary && row.data[primary.id] !== '' && row.data[primary.id] != null)
                ? fieldText(primary, row.data[primary.id]) : 'Sin nombre';
              const fields = cardFields(visibleColumns, row, primary?.id, stack.id);
              return (
                <li
                  key={row.id}
                  data-row={row.id}
                  draggable={canEdit}
                  onDragStart={(e) => {
                    e.dataTransfer.setData('text/plain', row.id);
                    e.dataTransfer.effectAllowed = 'move';
                  }}
                  onClick={() => onOpen(row)}
                  className="cursor-pointer space-y-2 rounded-xl border border-line bg-surface p-3 shadow-2xs [overflow-wrap:anywhere] hover:border-accent"
                >
                  <button type="button" className="block w-full text-left text-sm font-bold text-ink">{title}</button>
                  {fields.length > 0 && (
                    <dl className="space-y-1 text-xs">
                      {fields.map((column) => (
                        <div key={column.id} className="flex justify-between gap-2">
                          <dt className="text-ink-3">{column.name}</dt>
                          <dd className="text-right text-ink">{fieldText(column, row.data[column.id])}</dd>
                        </div>
                      ))}
                    </dl>
                  )}
                  {canEdit && (
                    <div
                      onClick={(e) => e.stopPropagation()}
                      onKeyDown={(e) => {
                        if (e.key !== 'Escape' || menu !== row.id) return;
                        e.stopPropagation();
                        setMenu(null);
                        e.currentTarget.querySelector<HTMLElement>('[data-move]')?.focus();
                      }}
                      className="border-t border-line pt-1"
                    >
                      <button
                        type="button"
                        data-move
                        aria-expanded={menu === row.id}
                        aria-label={`Mover a… «${title}»`}
                        onClick={() => setMenu(menu === row.id ? null : row.id)}
                        className="min-h-11 rounded-lg px-2 text-xs font-semibold text-accent"
                      >
                        Mover a…
                      </button>
                      {menu === row.id && (
                        <ul className="space-y-1">
                          {targets.filter((t) => t.id !== lane.id).map((target) => (
                            <li key={target.id ?? ''}>
                              <button
                                type="button"
                                onClick={() => move(row.id, target.id)}
                                className="min-h-11 w-full rounded-lg border border-line px-2 text-left text-xs text-ink"
                              >
                                {target.value}
                              </button>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}
