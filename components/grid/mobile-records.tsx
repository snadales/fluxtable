'use client';

import { useState } from 'react';
import type { ColumnDef, RowData } from './data-grid';
import { FieldValue, fieldText } from '@/components/fields/field-value';

export const recordValue = fieldText;

export function MobileRecords({ columns, rows, open }: {
  columns: ColumnDef[];
  rows: RowData[];
  open: (row: RowData) => void;
}) {
  const [page, setPage] = useState(0);
  const last = Math.max(0, Math.ceil(rows.length / 30) - 1);
  const current = Math.min(last, page);
  const primary = columns.find(c => c.isPrimary) ?? columns[0];
  const details = columns.filter(c => c !== primary).slice(0, 3);
  return <section aria-label="Registros" className="space-y-3">
    <ul className="space-y-3">
      {rows.slice(current * 30, current * 30 + 30).map(row => <li key={row.id}>
        <button type="button" onClick={() => open(row)}
          className="block w-full rounded-xl border border-line bg-surface p-4 text-left [overflow-wrap:anywhere]">
          <span className="block font-bold text-ink">{primary ? recordValue(primary, row.data[primary.id]) : 'Registro'}</span>
          <dl className="mt-2 grid gap-2 text-sm">{details.map(c => <div key={c.id}>
            <dt className="text-ink-3">{c.name}</dt>
            <dd><FieldValue column={c} value={row.data[c.id]} /></dd>
          </div>)}</dl>
        </button>
      </li>)}
    </ul>
    {last > 0 && <nav aria-label="Páginas de registros" className="flex items-center justify-between">
      <button disabled={current === 0} onClick={() => setPage(current - 1)}>Anterior</button>
      <span>Página {current + 1} de {last + 1}</span>
      <button disabled={current === last} onClick={() => setPage(current + 1)}>Siguiente</button>
    </nav>}
  </section>;
}
