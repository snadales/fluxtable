'use client';

import { useRef, useState } from 'react';
import type { ColumnDef, RowData } from './data-grid';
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

const STYLE = 'w-full min-h-11 px-3 py-2 rounded-xl border border-line bg-surface-sunken text-base md:text-xs text-ink outline-none focus:ring-2 focus:ring-accent aria-[invalid=true]:border-danger';

type Result = { row: RowData } | { error: string; fieldId?: string };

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
    if (Object.keys(invalid).length) return setMessage('Revisa los campos marcados.');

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
    if (column) setErrors({ [column.id]: result.error });
    setMessage(`${result.error} Lo que escribiste sigue en el formulario.`);
  };

  return (
    <form onSubmit={submit} noValidate className="space-y-4 text-xs">
      {columns.map((col) => {
        const name = formControlName(col);
        const error = errors[col.id];
        const control = { id: `form-${name}`, name, 'aria-invalid': Boolean(error), 'aria-describedby': `help-${name}` };
        const type = col.type as string;
        const options: { id?: string; value: string }[] = col.options?.options ?? [];

        return (
          <div key={col.id} className="space-y-1">
            <label htmlFor={control.id} className="block font-semibold text-ink">{col.name}</label>

            {RECORD_ONLY_TYPES.includes(type) ? (
              <p id={control.id} className="text-ink-2">Se completa en el registro</p>
            ) : type === 'boolean' ? (
              <input {...control} type="checkbox" className="h-11 w-11" />
            ) : type === 'select' || type === 'multiselect' ? (
              <select {...control} multiple={type === 'multiselect'} className={STYLE}>
                {type === 'select' && <option value="">Sin asignar</option>}
                {options.map((o) => <option key={o.id ?? o.value} value={o.id ?? o.value}>{o.value}</option>)}
              </select>
            ) : (
              <input
                {...control}
                type={type === 'date' ? 'date' : 'text'}
                inputMode={['number', 'currency', 'progress', 'rating'].includes(type) ? 'decimal' : undefined}
                placeholder={type === 'rating' ? '1 a 5' : undefined}
                className={STYLE}
              />
            )}

            {error && <p className="text-[11px] text-danger">{error}</p>}
            <p id={`help-${name}`} className="text-[11px] text-ink-3">
              {HELP_TEXTS[col.name] ?? `Ingrese el valor para el campo ${col.name}.`}
            </p>
          </div>
        );
      })}

      {message && <p role="alert" className="text-danger">{message}</p>}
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
