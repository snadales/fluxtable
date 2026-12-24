'use client';

import { useState } from 'react';
import type { ColumnDef, RowData } from './data-grid';
import { formatCurrency, formatDate, formatNumber } from '@/lib/formatters';
import { VALIDATION_MESSAGES, validateRecord } from '@/lib/record-validation';

export function recordValue(column: ColumnDef, value: unknown): string {
  if (value == null || value === '') return '—';
  if (column.type === 'number') return formatNumber(String(value), column.options?.format);
  if (column.type === 'currency') return formatCurrency(String(value), column.options).formattedText;
  if (column.type === 'date') return formatDate(String(value), column.options?.dateFormat);
  if (column.type === 'boolean') return value ? 'Sí' : 'No';
  if (column.type === 'select') {
    return column.options?.options?.find((option: { id: string; value: string }) =>
      option.id === value || option.value === value)?.value ?? String(value);
  }
  if (column.type === 'progress') return formatNumber(String(value), 'percent');
  return String(value);
}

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
            <dd>{recordValue(c, row.data[c.id])}</dd>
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

export function RecordField({ column, value, save }: {
  column: ColumnDef;
  value: unknown;
  save: (value: unknown) => void;
}) {
  const numeric = ['number', 'currency', 'progress', 'rating'].includes(column.type);
  const date = column.type === 'date';
  const range = column.type === 'progress' || column.options?.format === 'percent';
  const initial = value == null ? '' : String(value);
  const [draft, setDraft] = useState(date ? initial.slice(0, 10) : initial);
  const [error, setError] = useState<string | null>(null);
  const original = date ? initial.slice(0, 10) : initial;
  const commit = (input: HTMLInputElement) => {
    // Con letras, un input numérico entrega "": no debe confundirse con borrar el valor.
    if (input.validity.badInput) return setError(numeric ? VALIDATION_MESSAGES.INVALID_NUMBER : VALIDATION_MESSAGES.INVALID_DATE);
    if (draft === original) return setError(null);
    const { values, errors } = validateRecord({ [column.id]: draft }, [column]);
    if (errors.length) return setError(errors[0].message);
    if (!input.validity.valid) return setError('Valor fuera de rango');
    setError(null);
    save(draft === '' ? null : values[column.id]);
  };
  const style = 'w-full min-h-11 rounded-lg border border-line-control bg-surface p-2 text-base text-ink';
  return <label className="block space-y-1 text-sm text-ink">
    <span className="block font-semibold">{column.name}</span>
    {column.type === 'boolean' ? <input type="checkbox" checked={Boolean(value)}
      onChange={e => save(e.target.checked)} className="h-11 w-11" /> :
      column.type === 'select' ? <select className={style} value={initial}
        onChange={e => save(e.target.value || null)}>
        <option value="">Sin asignar</option>
        {(column.options?.options ?? []).map((option: { id: string; value: string }) =>
          <option key={option.id} value={option.id}>{option.value}</option>)}
      </select> : <input className={style} type={numeric ? 'number' : date ? 'date' : 'text'}
        inputMode={numeric ? 'decimal' : undefined} step={column.type === 'rating' ? 1 : 'any'}
        min={range || column.type === 'rating' ? 0 : undefined}
        max={range ? 100 : column.type === 'rating' ? 5 : undefined}
        aria-invalid={error ? true : undefined} value={draft}
        onChange={e => { setDraft(e.target.value); setError(null); }} onBlur={e => commit(e.target)}
        onKeyDown={e => {
          if (e.key !== 'Escape' || !error) return;
          e.stopPropagation();
          setDraft(original);
          setError(null);
        }} />}
    {error && <span role="alert" className="block text-danger">{error}</span>}
  </label>;
}
