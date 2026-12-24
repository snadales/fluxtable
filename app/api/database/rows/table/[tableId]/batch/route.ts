import { NextRequest, NextResponse } from 'next/server';
import { db, schema } from '@/db';
import { eq, and, isNull, inArray, sql } from 'drizzle-orm';
import { authorizeTable } from '@/lib/auth/database-access';
import { applyRecordPolicy, checkRecordValues, checkSeenTexts } from '@/lib/record-policy';
import { buildActorLineage } from '@/lib/audit/audit-helper';
import { presentRow, recordEvents } from '@/lib/record-events';
import { uniqueFieldConflict } from '@/lib/unique-field-conflict';

interface RouteContext {
  params: Promise<{ tableId: string }>;
}

// 1. Batch Create Rows (POST)
export async function POST(req: NextRequest, context: RouteContext) {
  try {
    const { tableId: rawTableId } = await context.params;
    const access = await authorizeTable(req, rawTableId);
    if (!access.authenticated) return access.response;
    const { tableId, actor } = access;

    const searchParams = req.nextUrl.searchParams;
    const userFieldNames = searchParams.get('user_field_names') === 'true';
    const body = await req.json();
    const items: any[] = body.items || (Array.isArray(body) ? body : []);

    if (!items.length) {
      return NextResponse.json({ error: 'INVALID_BATCH', message: 'La lista items no puede estar vacía' }, { status: 400 });
    }

    // Obtener campos de la tabla para mapeo
    const tableFields = await db
      .select()
      .from(schema.fields)
      .where(and(eq(schema.fields.tableId, tableId as any), isNull(schema.fields.deletedAt)));

    const nameToIdMap: Record<string, string> = Object.create(null);
    for (const f of tableFields) {
      nameToIdMap[f.name] = f.id;
    }

    const existingCount = await db
      .select({ count: sql<number>`count(*)` })
      .from(schema.records)
      .where(and(eq(schema.records.tableId, tableId as any), isNull(schema.records.deletedAt)));
    const baseOrder = Number(existingCount[0]?.count || 0);

    // Preparar registros
    const recordsToInsert = items.map((item, idx) => {
      const rowData: Record<string, any> = {};
      for (const [key, val] of Object.entries(item)) {
        if (key === 'id' || key === 'order') continue;
        const targetId = (Object.hasOwn(nameToIdMap, key) ? nameToIdMap[key] : key);
        rowData[targetId] = val;
      }
      return {
        tableId: tableId as any,
        order: baseOrder + idx + 1,
        version: 1,
        data: rowData,
        actorLineage: buildActorLineage({}, 'create', actor),
        createdBy: `${actor.agentClient}:${actor.actorName}`,
        updatedBy: `${actor.agentClient}:${actor.actorName}`,
      };
    });

    for (const [index, row] of recordsToInsert.entries()) {
      const denied = checkRecordValues(tableId, tableFields, row.data, index) ??
        applyRecordPolicy(tableFields, actor, row.data);
      if (denied) return denied;
    }

    const inserted = await db.transaction(async (tx) => {
      const rows = await tx.insert(schema.records).values(recordsToInsert).returning();
      await recordEvents(tx, access, 'rows.created', rows.map((after) => ({ after })), tableFields, userFieldNames);
      return rows;
    });
    return NextResponse.json({ items: inserted.map((row) => presentRow(row, tableFields, userFieldNames)) }, { status: 201 });
  } catch (err: any) {
    const fieldId = uniqueFieldConflict(err);
    if (fieldId) return NextResponse.json({ error: 'UNIQUE_FIELD_CONFLICT', fieldId }, { status: 409 });
    console.error('Error en batch insert:', err);
    return NextResponse.json({ error: 'ERROR_BATCH_CREATION', message: err.message }, { status: 500 });
  }
}

// 2. Batch Update Rows (PATCH)
export async function PATCH(req: NextRequest, context: RouteContext) {
  try {
    const { tableId: rawTableId } = await context.params;
    const access = await authorizeTable(req, rawTableId);
    if (!access.authenticated) return access.response;
    const { tableId, actor } = access;

    const searchParams = req.nextUrl.searchParams;
    const userFieldNames = searchParams.get('user_field_names') === 'true';
    const body = await req.json();
    const items: any[] = body.items || (Array.isArray(body) ? body : []);

    if (!items.length) {
      return NextResponse.json({ error: 'INVALID_BATCH', message: 'La lista items no puede estar vacía' }, { status: 400 });
    }

    // Obtener campos de la tabla para mapeo
    const tableFields = await db
      .select()
      .from(schema.fields)
      .where(and(eq(schema.fields.tableId, tableId as any), isNull(schema.fields.deletedAt)));

    const nameToIdMap: Record<string, string> = Object.create(null);
    for (const f of tableFields) {
      nameToIdMap[f.name] = f.id;
    }

    const ids = items.map((item) => item.id).filter(Boolean).map(String);
    const updatedRows = await db.transaction(async (tx) => {
      const rows = await tx.select().from(schema.records).where(and(
        eq(schema.records.tableId, tableId), isNull(schema.records.deletedAt), inArray(schema.records.id, ids),
      )).orderBy(schema.records.id).for('update');
      const byId = new Map(rows.map((row) => [row.id, row]));
      const updates = [];

      for (const [index, item] of items.entries()) {
        const current = byId.get(String(item.id));
        if (!current) continue;
        const expectedVersion = item.version ?? item.expected_version;
        if (expectedVersion !== undefined && Number(expectedVersion) !== current.version) {
          return NextResponse.json({ error: 'CONFLICT_OPTIMISTIC_LOCK', currentVersion: current.version }, { status: 409 });
        }
        const changes: Record<string, unknown> = {};
        for (const [key, value] of Object.entries(item)) {
          if (['id', 'order', 'version', 'expected_version', 'textos_vistos', '_content', '_version'].includes(key)) continue;
          changes[(Object.hasOwn(nameToIdMap, key) ? nameToIdMap[key] : key)] = value;
        }
        const denied = checkRecordValues(tableId, tableFields, changes, index) ??
          applyRecordPolicy(tableFields, actor, changes, current.data) ??
          checkSeenTexts(tableFields, actor, changes, current.data, item.textos_vistos);
        if (denied) return denied;
        const data = { ...current.data, ...changes };
        updates.push({ current, data });
        byId.set(current.id, { ...current, data, version: current.version + 1 });
      }

      const results = [];
      for (const { current, data } of updates) {
        const actorLineage = buildActorLineage(current.actorLineage, 'update', actor);
        const [updated] = await tx.update(schema.records).set({
          data, version: current.version + 1, updatedAt: new Date(), actorLineage,
          updatedBy: `${actor.agentClient}:${actor.actorName}`,
        }).where(eq(schema.records.id, current.id)).returning();
        results.push({ before: current, after: updated });
      }
      await recordEvents(tx, access, 'rows.updated', results, tableFields, userFieldNames);
      return results.map(({ after }) => presentRow(after, tableFields, userFieldNames));
    });
    if (updatedRows instanceof NextResponse) return updatedRows;
    return NextResponse.json({ items: updatedRows });
  } catch (err: any) {
    const fieldId = uniqueFieldConflict(err);
    if (fieldId) return NextResponse.json({ error: 'UNIQUE_FIELD_CONFLICT', fieldId }, { status: 409 });
    console.error('Error en batch update:', err);
    return NextResponse.json({ error: 'ERROR_BATCH_UPDATE', message: err.message }, { status: 500 });
  }
}

// 3. Batch Delete Rows (DELETE)
export async function DELETE(req: NextRequest, context: RouteContext) {
  try {
    const { tableId: rawTableId } = await context.params;
    const access = await authorizeTable(req, rawTableId);
    if (!access.authenticated) return access.response;
    const { tableId } = access;

    const body = await req.json();
    const items: (string | number)[] = body.items || (Array.isArray(body) ? body : []);

    if (!items.length) {
      return NextResponse.json({ error: 'INVALID_BATCH', message: 'La lista items no puede estar vacía' }, { status: 400 });
    }

    const stringIds = items.map(String);

    const deleted = await db.transaction(async (tx) => {
      const rows = await tx.update(schema.records).set({ deletedAt: new Date() })
        .where(and(eq(schema.records.tableId, tableId), isNull(schema.records.deletedAt), inArray(schema.records.id, stringIds)))
        .returning();
      if (rows.length) {
        const fields = await tx.select().from(schema.fields)
          .where(and(eq(schema.fields.tableId, tableId), isNull(schema.fields.deletedAt)));
        await recordEvents(tx, access, 'rows.deleted', rows.map((before) => ({ before })), fields,
          req.nextUrl.searchParams.get('user_field_names') === 'true');
      }
      return rows;
    });
    return NextResponse.json({ success: true, deletedCount: deleted.length });
  } catch (err: any) {
    const fieldId = uniqueFieldConflict(err);
    if (fieldId) return NextResponse.json({ error: 'UNIQUE_FIELD_CONFLICT', fieldId }, { status: 409 });
    console.error('Error en batch delete:', err);
    return NextResponse.json({ error: 'ERROR_BATCH_DELETE', message: err.message }, { status: 500 });
  }
}
