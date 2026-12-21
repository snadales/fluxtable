import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { and, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import { NextRequest, NextResponse } from 'next/server';
import { db, schema } from '@/db';
import { authorizeTable, hasRole, isUuid } from './auth/database-access';
import { buildActorLineage } from './audit/audit-helper';
import { conversionInput, convertibleTypes, convertValue, referencesField, validFieldOptions } from './field-conversion';
import { recordEvents } from './record-events';
import { uniqueFieldConflict } from './unique-field-conflict';

const { fields, records, views, snapshots } = schema;
type Field = typeof fields.$inferSelect;
type Row = typeof records.$inferSelect;
type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Access = Extract<Awaited<ReturnType<typeof authorizeTable>>, { authenticated: true }>;
type Cell = { id: string; key: string; before: unknown; after: unknown };
type Copy = {
  conversion: { type: Field['type']; options: Field['options']; updatedAt: string };
  fields: [Field];
  records: Cell[];
};
type Snapshot = typeof snapshots.$inferSelect;
export function isColumnCopy(data: Snapshot['data']): data is Copy {
  return 'conversion' in data;
}

function error(message: string, status = 409) {
  return NextResponse.json({ error: message }, { status });
}

async function dependencies(tx: Transaction, field: Field) {
  const computed = await tx.select({ tableId: fields.tableId, name: fields.name, options: fields.options }).from(fields)
    .where(and(inArray(fields.type, ['formula', 'lookup', 'rollup']), isNull(fields.deletedAt),
      or(eq(fields.tableId, field.tableId), sql`position(${field.id} in ${fields.options}::text) > 0`)));
  const saved = await tx.select({ name: views.name, scope: views.scope, config: views.config }).from(views).where(eq(views.tableId, field.tableId));
  const blocked = new Set<string>();
  for (const other of computed) {
    if (other.tableId === field.tableId && referencesField(other.options, field)) blocked.add(other.name);
    if (other.tableId !== field.tableId) {
      blocked.add('Campo relacionado en otra tabla');
    }
  }
  for (const view of saved) {
    if (referencesField(view.config.filters, field)) blocked.add(view.scope === 'personal' ? 'Vista personal' : 'Vista «' + view.name + '»');
  }
  return [...blocked];
}

async function readRows(tx: Transaction, tableId: string, lock: boolean) {
  const query = tx.select().from(records).where(and(eq(records.tableId, tableId), isNull(records.deletedAt)))
    .orderBy(records.id);
  return lock ? query.for('update') : query;
}

async function writeCells(tx: Transaction, access: Access, rows: Row[], cells: Cell[], restore: boolean) {
  if (!cells.some(cell => !isDeepStrictEqual(cell.before, cell.after))) return;
  const byId = new Map(rows.map(row => [row.id, row]));
  const changes = [];
  for (const cell of cells) {
    if (isDeepStrictEqual(cell.before, cell.after)) continue;
    const before = byId.get(cell.id)!;
    const [after] = await tx.update(records).set({
      data: { ...before.data, [cell.key]: restore ? cell.before : cell.after },
      version: before.version + 1, updatedAt: new Date(),
      updatedBy: access.actor.agentClient + ':' + access.actor.actorName,
      actorLineage: buildActorLineage(before.actorLineage, 'update', access.actor),
    }).where(eq(records.id, cell.id)).returning();
    changes.push({ before, after });
  }
  const columns = await tx.select().from(fields).where(and(eq(fields.tableId, access.tableId), isNull(fields.deletedAt)));
  for (let i = 0; i < changes.length; i += 500) {
    await recordEvents(tx, access, 'rows.updated', changes.slice(i, i + 500), columns, true);
  }
}

function cellKey(row: Row, field: Field) {
  if (Object.hasOwn(row.data, field.id)) return field.id;
  if (Object.hasOwn(row.data, field.name)) return field.name;
}

export async function convertColumn(req: NextRequest, fieldId: string, body: unknown, patch = false) {
  if (!isUuid(fieldId)) return error('Campo no encontrado', 404);
  const current = await db.query.fields.findFirst({ where: and(eq(fields.id, fieldId), isNull(fields.deletedAt)) });
  if (!current) return error('Campo no encontrado', 404);
  const access = await authorizeTable(req, current.tableId, 'editor');
  if (!access.authenticated) return access.response;
  const input = conversionInput.safeParse(body);
  if (!input.success || !validFieldOptions(input.data.targetType, input.data.options)) {
    return error('Tipo u opciones de conversión inválidos', 400);
  }
  const { targetType: type, options, dryRun, revision } = input.data;
  try {
    return await db.transaction(async tx => {
      const query = tx.select().from(fields).where(and(eq(fields.id, fieldId), isNull(fields.deletedAt)));
      const [field] = await (dryRun ? query : query.for('update'));
      if (!field || field.tableId !== access.tableId) return error('Campo no encontrado', 404);
      if (field.protegido || !convertibleTypes.some(t => t === field.type)) {
        return error('No se puede convertir este campo protegido, calculado o vinculado');
      }
      if (access.actor.actorType !== 'user' && ['texto_final', 'borrador'].includes(field.name)) {
        return error('Se requiere una sesión humana', 403);
      }
      const blocked = await dependencies(tx, field);
      if (blocked.length) {
        return NextResponse.json({ error: 'Revisa las dependencias antes de convertir', dependencies: blocked }, { status: 409 });
      }
      const rows = await readRows(tx, field.tableId, !dryRun);
      const cells: Cell[] = [];
      const failures = [];
      for (const row of rows) {
        const key = cellKey(row, field);
        if (!key) continue;
        const before = row.data[key];
        const after = convertValue(before, field, { type, options });
        if (after === undefined) failures.push({ id: row.id, value: before });
        else cells.push({ id: row.id, key, before, after });
      }
      const digest = createHash('sha256').update(JSON.stringify([field, type, options, cells, failures])).digest('hex');
      const result = { affected: cells.length, failed: failures.length, failures, samples: cells.slice(0, 5), revision: digest };
      if (dryRun) return NextResponse.json(result);
      if (revision !== undefined && revision !== digest) return error('Los datos cambiaron. Repite la vista previa.');
      if (failures.length) {
        return NextResponse.json({ ...result, error: 'Corrige los valores incompatibles antes de guardar' }, { status: 422 });
      }
      const updatedAt = new Date();
      const data: Copy = { fields: [field], records: cells, conversion: { type, options, updatedAt: updatedAt.toISOString() } };
      const [updated] = await tx.update(fields).set({ type, options, updatedAt }).where(eq(fields.id, field.id)).returning();
      await writeCells(tx, access, rows, cells, false);
      const [copy] = await tx.insert(snapshots).values({
        createdAt: new Date(),
        tableId: field.tableId, name: 'Conversión de ' + field.name, data,
        createdById: access.actor.actorType === 'user' ? access.actor.actorId : null,
      }).returning({ id: snapshots.id });
      return NextResponse.json({ ...(patch ? updated : { ...result, field: updated }), snapshotId: copy.id });
    });
  } catch (cause) {
    if (uniqueFieldConflict(cause)) return error('La conversión generaría valores duplicados');
    return error('No se pudo convertir la columna', 500);
  }
}

export async function restoreColumn(req: NextRequest, copy: Snapshot, data: Copy) {
  const access = await authorizeTable(req, copy.tableId!, 'editor');
  if (!access.authenticated) return access.response;
  if (access.actor.actorType !== 'user' || (!hasRole(access.role, 'admin') &&
    (access.actor.actorId !== copy.createdById || Date.now() - copy.createdAt.getTime() > 30000))) {
    return error('No tienes permiso para restaurar esta copia', 403);
  }
  return db.transaction(async tx => {
    const [original] = data.fields;
    const [field] = await tx.select().from(fields).where(and(eq(fields.id, original.id),
      eq(fields.tableId, access.tableId), isNull(fields.deletedAt))).for('update');
    if (!field || field.protegido || field.updatedAt.toISOString() !== data.conversion.updatedAt ||
      field.type !== data.conversion.type || !isDeepStrictEqual(field.options, data.conversion.options)) {
      return error('La columna cambió después de la conversión');
    }
    const blocked = await dependencies(tx, field);
    if (blocked.length) return error('Hay dependencias en ' + blocked.join(', '));
    const rows = await readRows(tx, access.tableId, true);
    const cells = new Map(data.records.map(cell => [cell.id, cell]));
    for (const row of rows) {
      const key = cellKey(row, field);
      const cell = cells.get(row.id);
      if (key !== cell?.key || (key && !isDeepStrictEqual(row.data[key], cell?.after))) {
        return error('Hay cambios posteriores en la columna');
      }
      cells.delete(row.id);
    }
    if (cells.size) return error('Faltan registros de la copia');
    await tx.update(fields).set({ type: original.type, options: original.options, updatedAt: new Date() })
      .where(eq(fields.id, original.id));
    await writeCells(tx, access, rows, data.records, true);
    return NextResponse.json({ success: true, restoredCount: data.records.length });
  });
}
