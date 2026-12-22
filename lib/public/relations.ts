import { and, asc, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import { db, schema } from '@/db';
import { isUuid } from '@/lib/auth/database-access';
import { sensitive, type Field } from './view';

const { recordRelations: edges, records, fields, tables, bases } = schema;
type Row = { id: string; data: Record<string, unknown> };

// Solo seguir aristas persistidas por el servidor. Los UUID del JSON de una celda no autorizan consultas.
export async function resolveRelations(rows: Row[], visible: Field[], workspaceId: string) {
  const sources = new Set(visible.filter(f => f.type === 'relation').map(f => f.id));
  const calculated = visible.filter(f => ['lookup', 'rollup'].includes(f.type) && isUuid(f.options.relationFieldId));
  // No reutilizar resultados anteriores de un cálculo si su fuente dejó de estar autorizada.
  for (const row of rows) {
    for (const field of calculated) delete row.data[field.id];
  }
  const relationIds = [...sources];
  if (!rows.length || !relationIds.length) return;

  const targetIds = calculated.map(f => f.options.targetFieldId ?? f.options.fieldId).filter(isUuid);
  const targets = await db.select({
    source: edges.sourceRecordId, relation: edges.fieldId, field: fields,
    primary: tables.primaryFieldId, value: sql<unknown>`${records.data} -> ${fields.id}::text`,
  }).from(edges)
    .innerJoin(records, eq(edges.targetRecordId, records.id))
    .innerJoin(tables, eq(records.tableId, tables.id))
    .innerJoin(bases, eq(tables.baseId, bases.id))
    .innerJoin(fields, eq(fields.tableId, tables.id))
    .where(and(inArray(edges.sourceRecordId, rows.map(r => r.id)), inArray(edges.fieldId, relationIds),
      eq(bases.workspaceId, workspaceId), isNull(bases.deletedAt), isNull(tables.deletedAt),
      isNull(records.deletedAt), isNull(fields.deletedAt),
      or(eq(fields.id, tables.primaryFieldId), eq(fields.isPrimary, true), inArray(fields.id, targetIds))))
    .orderBy(asc(edges.order), asc(edges.id));

  const bySource = new Map<string, Map<string, unknown[]>>();
  for (const { source, relation, field, value, primary } of targets) {
    if (field.type === 'attachment' || sensitive(field) ||
        (field.tableId === visible[0].tableId && !visible.some(f => f.id === field.id))) continue;
    const values = bySource.get(source) ?? new Map<string, unknown[]>();
    bySource.set(source, values);
    const add = (id: string) => {
      const group = values.get(id) ?? [];
      group.push(value);
      values.set(id, group);
    };
    if (primary ? primary === field.id : field.isPrimary) add(relation);
    for (const f of calculated) {
      if (relation === f.options.relationFieldId && field.id === (f.options.targetFieldId ?? f.options.fieldId)) add(f.id);
    }
  }
  for (const row of rows) {
    const values = bySource.get(row.id);
    if (!values) continue;
    for (const field of visible) {
      const items = values.get(field.id);
      if (!items) continue;
      if (field.type !== 'rollup') {
        row.data[field.id] = items;
        continue;
      }
      const numbers = items.filter(n => n != null && n !== '').map(Number).filter(Number.isFinite);
      const sum = numbers.reduce((a, b) => a + b, 0);
      switch (String(field.options.aggregation ?? field.options.rollupFunction ?? 'SUM').toUpperCase()) {
        case 'COUNT': row.data[field.id] = items.length; break;
        case 'AVG': row.data[field.id] = numbers.length ? sum / numbers.length : null; break;
        case 'SUM': row.data[field.id] = sum; break;
      }
    }
  }
}
