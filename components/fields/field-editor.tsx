'use client';

import { useState } from 'react';
import type { ColumnDef } from '@/components/grid/data-grid';
import { FormField } from '@/components/ui/form-field';
import { parseLocaleNumber } from '@/lib/form-values';
import { VALIDATION_MESSAGES, validateRecord } from '@/lib/record-validation';
import { FieldValue, UNKNOWN_OPTION, chosenOptions } from './field-value';

export const READ_ONLY_REASONS: Record<string, string> = {
  attachment: 'Solo lectura: los adjuntos no se editan desde el registro.',
  relation: 'Solo lectura: la relación no se edita desde el registro.',
  formula: 'Solo lectura: se calcula con una fórmula.',
  lookup: 'Solo lectura: se toma de un registro relacionado.',
  rollup: 'Solo lectura: resume los registros relacionados.',
};

const STYLE = 'w-full min-h-11 rounded-lg border border-line-control bg-surface p-2 text-base text-ink aria-[invalid=true]:border-error';
const NUMERIC = ['number', 'currency', 'progress', 'rating'];

export function FieldEditor({ column, value, save }: {
  column: ColumnDef;
  value: unknown;
  save: (value: unknown) => void;
}) {
  const type = column.type as string;
  const format = column.options?.format;
  const numeric = NUMERIC.includes(type);
  const date = type === 'date';
  const stored = value == null ? '' : String(value);
  const original = date ? stored.slice(0, 10) : numeric ? stored.replace('.', ',') : stored;
  const [draft, setDraft] = useState(original);
  const [error, setError] = useState<string>();
  const id = `registro-${column.fieldId ?? column.id}`;

  const reason = READ_ONLY_REASONS[type];
  if (reason) {
    return <div role="group" aria-labelledby={`${id}-nombre`} className="space-y-1 text-sm text-ink">
      <p id={`${id}-nombre`} className="font-semibold">{column.name}</p>
      <div><FieldValue column={column} value={value} /></div>
      <p className="text-[11px] text-ink-3">{reason}</p>
    </div>;
  }

  const commit = (badInput: boolean) => {
    // Un selector de fecha a medio escribir entrega "": no debe confundirse con borrar el valor.
    if (badInput) return setError(VALIDATION_MESSAGES.INVALID_DATE);
    if (draft === original) return setError(undefined);
    let next: unknown = draft;
    if (numeric && draft.trim() !== '') {
      next = parseLocaleNumber(draft);
      if (next === null) return setError(VALIDATION_MESSAGES.INVALID_NUMBER);
      if (type === 'rating' && (!Number.isInteger(next) || (next as number) < 0 || (next as number) > 5)) {
        return setError('La calificación va de 0 a 5');
      }
    }
    const { values, errors } = validateRecord({ [column.id]: next }, [column]);
    if (errors.length) return setError(errors[0].message);
    setError(undefined);
    save(draft.trim() === '' ? null : values[column.id]);
  };

  const options: { id?: string; value: string }[] = column.options?.options ?? [];
  const chosen = chosenOptions(column, value);
  const unknown = chosen.filter((o) => !o.id);
  const chosenIds = chosen.map((o) => o.id ?? o.raw);
  const email = type === 'email' || format === 'email';
  const url = type === 'url' || format === 'url';

  return <div className="text-sm">
    <FormField id={id} label={column.name} error={error} group={type === 'multiselect'}>
      {(control) => type === 'boolean' ? (
        <input {...control} type="checkbox" checked={Boolean(value) && value !== 'false'}
          onChange={(e) => save(e.target.checked)} className="h-11 w-11" />
      ) : type === 'multiselect' ? (
        <div>
          {[...options.map((o) => ({ key: o.id ?? o.value, label: o.value })),
            ...unknown.map((o) => ({ key: o.raw, label: UNKNOWN_OPTION }))].map((o) => (
            <label key={o.key} className="flex min-h-11 items-center gap-2 text-ink">
              <input type="checkbox" className="h-5 w-5" checked={chosenIds.includes(o.key)}
                onChange={(e) => {
                  const next = e.target.checked ? [...chosenIds, o.key] : chosenIds.filter((key) => key !== o.key);
                  save(next.length ? next : null);
                }} />
              {o.label}
            </label>
          ))}
        </div>
      ) : type === 'select' ? (
        <select {...control} className={STYLE} value={chosenIds[0] ?? ''} onChange={(e) => save(e.target.value || null)}>
          <option value="">Sin asignar</option>
          {options.map((o) => <option key={o.id ?? o.value} value={o.id ?? o.value}>{o.value}</option>)}
          {unknown.map((o) => <option key={o.raw} value={o.raw}>{UNKNOWN_OPTION}</option>)}
        </select>
      ) : (
        <input {...control} className={STYLE} type={date ? 'date' : 'text'}
          inputMode={numeric || format === 'percent' ? 'decimal' : email ? 'email' : url ? 'url' : undefined}
          autoCapitalize={email || url ? 'none' : undefined}
          value={draft}
          onChange={(e) => { setDraft(e.target.value); setError(undefined); }}
          onBlur={(e) => commit(e.target.validity.badInput)}
          onKeyDown={(e) => {
            if (e.key !== 'Escape' || !error) return;
            e.stopPropagation();
            setDraft(original);
            setError(undefined);
          }} />
      )}
    </FormField>
  </div>;
}
