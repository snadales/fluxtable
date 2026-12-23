import { isDeepStrictEqual } from 'node:util';
import { NextResponse } from 'next/server';
import type { schema } from '@/db';
import type { ResolvedActor } from '@/lib/audit/audit-helper';

type Field = typeof schema.fields.$inferSelect;
type RowData = Record<string, unknown>;

export function selectLabel(field: Field, value: unknown) {
  const options = field.options.options;
  return Array.isArray(options) ? options.find((option) => option?.id === value)?.value ?? value : value;
}

/** Campos cuyo texto queda cubierto por la decisión humana. */
export const decidedTextFields = ['texto_final', 'borrador'];

type Protection = NonNullable<Field['protegido']>;
/** Valor neutro al que vuelve un campo protegido cuando un humano ya no puede dar por vigente su decisión. */
const resetValue = (protection: Protection) => protection.reinicio ?? 'Pendiente';

export function applyRecordPolicy(
  fields: Field[], actor: ResolvedActor, changes: RowData, previous: RowData = {},
) {
  for (const field of fields) {
    if (field.type !== 'number' || field.options.format !== 'percent' || !Object.hasOwn(changes, field.id)) continue;
    const value = changes[field.id];
    if (value == null || value === '') continue;
    const number = typeof value === 'string' && value.trim() ? Number(value.replace(',', '.')) : value;
    if (typeof number !== 'number' || !Number.isFinite(number) || number < 0 || number > 100) {
      return NextResponse.json({ error: 'INVALID_PERCENT', message: 'Indica un porcentaje entre 0 y 100' }, { status: 400 });
    }
    changes[field.id] = number;
  }
  const textChanged = fields.some((field) => decidedTextFields.includes(field.name) &&
    Object.hasOwn(changes, field.id) && !isDeepStrictEqual(changes[field.id], previous[field.id]));

  for (const field of fields) {
    if (field.protegido?.actor !== 'user') continue;
    if (actor.actorType !== 'user' && Object.hasOwn(changes, field.id) &&
        field.protegido.valores.includes(String(selectLabel(field, changes[field.id])))) {
      return NextResponse.json({
        error: 'HUMAN_APPROVAL_REQUIRED',
        message: 'Este valor requiere una sesión humana autenticada',
      }, { status: 403 });
    }

    // La decisión vale para el texto que se vio: si cambia sin decidir de nuevo, caduca (también si edita un humano).
    const decided = field.protegido.valores.includes(String(selectLabel(field, previous[field.id])));
    if (textChanged && decided && !Object.hasOwn(changes, field.id)) {
      changes[field.id] = resetValue(field.protegido);
    }
  }
  return null;
}

export function changedRecordFields(previous: RowData, current: RowData) {
  return Object.fromEntries(Object.entries(current)
    .filter(([key, value]) => !isDeepStrictEqual(previous[key], value))
    .map(([key, value]) => [key, { old: previous[key] ?? null, new: value }]));
}

export function fieldPolicy(value: unknown, actor: ResolvedActor) {
  if (value === undefined) return undefined;
  if (actor.actorType !== 'user') {
    return NextResponse.json({ error: 'HUMAN_FIELD_REQUIRED' }, { status: 403 });
  }
  if (value === null) return null;
  if (typeof value === 'object' && 'actor' in value && value.actor === 'user' &&
      'valores' in value && Array.isArray(value.valores) && value.valores.length > 0 &&
      value.valores.every((label) => typeof label === 'string' && label.length > 0)) {
    const reinicio = 'reinicio' in value ? value.reinicio : undefined;
    if (reinicio !== undefined && (typeof reinicio !== 'string' || !reinicio || value.valores.includes(reinicio))) {
      return NextResponse.json({ error: 'INVALID_FIELD_POLICY' }, { status: 400 });
    }
    return { actor: 'user' as const, valores: value.valores as string[],
      ...(reinicio === undefined ? {} : { reinicio }) };
  }
  return NextResponse.json({ error: 'INVALID_FIELD_POLICY' }, { status: 400 });
}

export function restoredRecordData(fields: Field[], previous: RowData): RowData {
  const data = { ...previous };
  for (const field of fields) {
    if (field.protegido?.actor === 'user' &&
        field.protegido.valores.includes(String(selectLabel(field, data[field.id])))) {
      data[field.id] = resetValue(field.protegido);
    }
  }
  return data;
}
