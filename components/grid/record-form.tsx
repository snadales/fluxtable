'use client';

import { useRef, useState } from 'react';
import type { ColumnDef, RowData } from './data-grid';
import { FormField } from '@/components/ui/form-field';
import { RECORD_ONLY_TYPES, formControlName, readFormValues } from '@/lib/form-values';

const HELP_TEXTS: Record<string, string> = {
  'Código Contenedor': 'Identificador único estándar ISO 6346 (4 letras + 6 dígitos).',
  'Estado Embarque': 'Seleccione la fase operativa actual en la cadena logística.',
  'Inversión FOB': 'Valor total en dólares americanos sin flete ni seguro.',
  'Costo Final Puesto': 'Costo nacionalizado puesto en bodega central.',
  'Avance Logístico': 'Porcentaje estimado de completitud de la ruta.',
  'Calificación Naviera': 'Puntuación de 1 a 5 estrellas para la empresa de transporte.',
  'Fecha Estimada Arribo': 'Fecha tentativa de descarga en puerto de destino.',
};

const STYLE = 'w-full min-h-11 px-3 py-2 rounded-xl border border-line bg-surface-sunken text-base md:text-xs text-ink outline-none focus:ring-2 focus:ring-accent aria-[invalid=true]:border-error';

type Result = { row: RowData } | { error: string; fieldId?: string };

/** Teclado móvil según el tipo del campo. */
function keyboard(type: string, format?: string) {
  if (['number', 'currency', 'progress'].includes(type) || format === 'percent') return 'decimal' as const;
  if (type === 'email' || format === 'email') return 'email' as const;
  if (type === 'url' || format === 'url') return 'url' as const;
  return undefined;
}

const focusField = (form: HTMLFormElement, name: string) => form.querySelector<HTMLElement>(`[name="${name}"]`)?.focus();

export function RecordForm({ columns, canEdit, create, view }: {
  columns: ColumnDef[];
  canEdit: boolean;
  create: (values: Record<string, unknown>) => Promise<Result>;
  view: (row: RowData) => void;
}) {
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [message, setMessage] = useState('');
  const [created, setCreated] = useState<RowData>();
  const [sending, setSending] = useState(false);
  const busy = useRef(false); // evita dos registros con dos toques seguidos

  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy.current) return;
    const form = event.currentTarget;
    const { values, errors: invalid } = readFormValues(columns, new FormData(form));
    setErrors(invalid);
    setCreated(undefined);
    setMessage('');
    const first = columns.find((c) => invalid[c.id]);
    if (first) {
      focusField(form, formControlName(first));
      return setMessage('Revisa los campos marcados.');
    }

    busy.current = true;
    setSending(true);
    const result = await create(values);
    busy.current = false;
    setSending(false);

    if ('row' in result) {
      form.reset();
      setCreated(result.row);
      return;
    }
    const column = columns.find((c) => c.fieldId && c.fieldId === result.fieldId);
    if (column) {
      setErrors({ [column.id]: result.error });
      focusField(form, formControlName(column));
    }
    setMessage(`${result.error} Lo que escribiste sigue en el formulario.`);
  };

  return (
    <form onSubmit={submit} noValidate className="space-y-4 text-xs">
      {columns.map((col) => {
        const name = formControlName(col);
        const type = col.type as string;
        const options: { id?: string; value: string }[] = col.options?.options ?? [];

        if (RECORD_ONLY_TYPES.includes(type)) {
          return (
            <div key={col.id} className="space-y-1">
              <p className="font-semibold text-ink">{col.name}</p>
              <p className="text-ink-2">Se completa en el registro</p>
            </div>
          );
        }

        const group = type === 'multiselect' || type === 'rating';

        return (
          <FormField
            key={col.id}
            id={`campo-${name}`}
            label={col.name}
            required={col.required && type !== 'boolean'}
            error={errors[col.id]}
            help={HELP_TEXTS[col.name]}
            group={group}
          >
            {(control) => type === 'boolean' ? (
              <input {...control} name={name} type="checkbox" className="h-11 w-11" />
            ) : group ? (
              <div className="flex flex-wrap gap-x-4">
                {(type === 'rating'
                  ? [{ value: '', label: 'Sin calificar' }, ...[1, 2, 3, 4, 5].map((n) => ({ value: String(n), label: String(n) }))]
                  : options.map((o) => ({ value: o.id ?? o.value, label: o.value }))
                ).map((choice) => (
                  <label key={choice.value} className="flex min-h-11 min-w-11 items-center gap-1.5 text-ink">
                    <input
                      type={type === 'rating' ? 'radio' : 'checkbox'}
                      name={name}
                      value={choice.value}
                      defaultChecked={type === 'rating' && choice.value === ''}
                      aria-invalid={control['aria-invalid']}
                      className="h-5 w-5"
                    />
                    {choice.label}
                  </label>
                ))}
              </div>
            ) : type === 'select' ? (
              <select {...control} name={name} className={STYLE}>
                <option value="">Sin asignar</option>
                {options.map((o) => <option key={o.id ?? o.value} value={o.id ?? o.value}>{o.value}</option>)}
              </select>
            ) : (
              <input
                {...control}
                name={name}
                type={type === 'date' ? 'date' : 'text'}
                inputMode={keyboard(type, col.options?.format)}
                autoCapitalize={['email', 'url'].includes(keyboard(type, col.options?.format) ?? '') ? 'none' : undefined}
                className={STYLE}
              />
            )}
          </FormField>
        );
      })}

      {message && <p role="alert" className="text-error">{message}</p>}
      {created && (
        <p role="status" className="text-ink">
          Registro creado.{' '}
          <button type="button" onClick={() => view(created)} className="min-h-11 font-semibold text-accent">Ver registro</button>
        </p>
      )}

      {canEdit && (
        <div className="pt-2">
          <button
            type="submit"
            disabled={sending}
            className="w-full min-h-11 py-2.5 px-4 bg-accent hover:bg-accent-strong disabled:opacity-60 text-white font-semibold rounded-xl shadow-sm transition-colors"
          >
            {sending ? 'Guardando…' : 'Guardar y Crear Registro'}
          </button>
        </div>
      )}
    </form>
  );
}
