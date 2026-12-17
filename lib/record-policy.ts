import { isDeepStrictEqual } from 'node:util';
import { NextResponse } from 'next/server';
import type { schema } from '@/db';
import type { ResolvedActor } from '@/lib/audit/audit-helper';

type Field = typeof schema.fields.$inferSelect;
type RowData = Record<string, unknown>;

function selectLabel(field: Field, value: unknown) {
  const options = field.options.options;
  return Array.isArray(options) ? options.find((option) => option?.id === value)?.value ?? value : value;
}

export function applyRecordPolicy(
  fields: Field[], actor: ResolvedActor, changes: RowData, previous: RowData = {},
) {
  if (actor.actorType === 'user') return null;

  for (const field of fields) {
    if (field.protegido?.actor !== 'user') continue;
    if (Object.hasOwn(changes, field.id) &&
        field.protegido.valores.includes(String(selectLabel(field, changes[field.id])))) {
      return NextResponse.json({
        error: 'HUMAN_APPROVAL_REQUIRED',
        message: 'Este valor requiere una sesión humana autenticada',
      }, { status: 403 });
    }

    const approved = field.name === 'decision' && field.protegido.valores.includes('Aprobar')
      && selectLabel(field, previous[field.id]) === 'Aprobar';
    if (approved && fields.some((candidate) =>
      ['texto_final', 'borrador'].includes(candidate.name) &&
      Object.hasOwn(changes, candidate.id) && !isDeepStrictEqual(changes[candidate.id], previous[candidate.id])
    )) {
      changes[field.id] = 'Pendiente';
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
    return { actor: 'user' as const, valores: value.valores as string[] };
  }
  return NextResponse.json({ error: 'INVALID_FIELD_POLICY' }, { status: 400 });
}

export function restoredRecordData(fields: Field[], previous: RowData): RowData {
  const data = { ...previous };
  for (const field of fields) {
    if (field.name === 'decision' && field.protegido?.actor === 'user' &&
        field.protegido.valores.includes('Aprobar') && selectLabel(field, data[field.id]) === 'Aprobar') {
      data[field.id] = 'Pendiente';
    }
  }
  return data;
}
