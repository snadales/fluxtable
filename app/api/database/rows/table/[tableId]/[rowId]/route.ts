import { NextRequest, NextResponse } from 'next/server';
import { db, schema } from '@/db';
import { eq, and, isNull } from 'drizzle-orm';
import { authorizeTable } from '@/lib/auth/database-access';
import { applyRecordPolicy, checkRecordValues, checkSeenTexts } from '@/lib/record-policy';
import { presentRow, recordEvents } from '@/lib/record-events';
import { takeContent } from '@/lib/record-content';
import { uniqueFieldConflict } from '@/lib/unique-field-conflict';
import { buildActorLineage } from '@/lib/audit/audit-helper';

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ tableId: string; rowId: string }> }
) {
  try {
    const { tableId: rawTableId, rowId } = await params;
    const access = await authorizeTable(req, rawTableId);
    if (!access.authenticated) return access.response;
    const { tableId } = access;
    const searchParams = req.nextUrl.searchParams;
    const userFieldNames = searchParams.get('user_field_names') === 'true';

    const [record] = await db
      .select()
      .from(schema.records)
      .where(and(eq(schema.records.id, rowId), eq(schema.records.tableId, tableId), isNull(schema.records.deletedAt)));

    if (!record) {
      return NextResponse.json({ error: 'ERROR_RECORD_NOT_FOUND' }, { status: 404 });
    }

    const tableFields = await db
      .select()
      .from(schema.fields)
      .where(and(eq(schema.fields.tableId, tableId as any), isNull(schema.fields.deletedAt)));

    return NextResponse.json(presentRow(record, tableFields, userFieldNames, true));
  } catch (err: any) {
    const fieldId = uniqueFieldConflict(err);
    if (fieldId) return NextResponse.json({ error: 'UNIQUE_FIELD_CONFLICT', fieldId }, { status: 409 });
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ tableId: string; rowId: string }> }
) {
  try {
    const { tableId: rawTableId, rowId } = await params;
    const access = await authorizeTable(req, rawTableId);
    if (!access.authenticated) return access.response;
    const { tableId, actor } = access;
    const searchParams = req.nextUrl.searchParams;
    const userFieldNames = searchParams.get('user_field_names') === 'true';
    const body = await req.json();

    const [existing] = await db
      .select()
      .from(schema.records)
      .where(and(eq(schema.records.id, rowId), eq(schema.records.tableId, tableId), isNull(schema.records.deletedAt)));

    if (!existing) {
      return NextResponse.json({ error: 'ERROR_RECORD_NOT_FOUND' }, { status: 404 });
    }

    // Mapear campos si es necesario
    const tableFields = await db
      .select()
      .from(schema.fields)
      .where(and(eq(schema.fields.tableId, tableId as any), isNull(schema.fields.deletedAt)));

    const nameToIdMap: Record<string, string> = Object.create(null);
    for (const f of tableFields) {
      nameToIdMap[f.name] = f.id;
    }

    const notes = takeContent(body, tableFields, userFieldNames);
    if (notes.denied) return notes.denied;

    const changes: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(notes.rest)) {
      if (['id', 'order', 'version', 'expected_version', 'textos_vistos'].includes(k)) continue;
      const targetId = (Object.hasOwn(nameToIdMap, k) ? nameToIdMap[k] : k);
      changes[targetId] = v;
    }

    const denied = checkRecordValues(tableId, tableFields, changes) ??
      applyRecordPolicy(tableFields, actor, changes, existing.data) ??
      checkSeenTexts(tableFields, actor, changes, existing.data, body.textos_vistos);
    if (denied) return denied;
    const updatedData = { ...existing.data, ...changes };

    // Control de concurrencia optimista
    const expectedVersion = body.version !== undefined 
      ? Number(body.version) 
      : (body.expected_version !== undefined ? Number(body.expected_version) : undefined);

    if (expectedVersion !== undefined && existing.version !== expectedVersion) {
      return NextResponse.json(
        { 
          error: 'CONFLICT_OPTIMISTIC_LOCK', 
          message: `El registro fue modificado concurrentemente (versión actual: ${existing.version}, esperada: ${expectedVersion})`,
          currentVersion: existing.version 
        }, 
        { status: 409 }
      );
    }

    // Resolver actor y auditoría
    const actorLineage = buildActorLineage(existing.actorLineage, 'update', actor);

    const updated = await db.transaction(async (tx) => {
      const [row] = await tx.update(schema.records).set({
        data: updatedData, version: existing.version + 1,
        ...(notes.content !== undefined && { content: notes.content }),
        updatedBy: `${actor.agentClient}:${actor.actorName}`, actorLineage, updatedAt: new Date(),
      }).where(and(eq(schema.records.id, rowId), eq(schema.records.tableId, tableId),
        isNull(schema.records.deletedAt), eq(schema.records.version, existing.version))).returning();
      if (row) await recordEvents(tx, access, 'rows.updated', [{ before: existing, after: row }], tableFields, userFieldNames);
      return row;
    });
    if (!updated) return NextResponse.json({ error: 'CONFLICT_CONCURRENT_UPDATE' }, { status: 409 });
    return NextResponse.json(presentRow(updated, tableFields, userFieldNames, true));
  } catch (err: any) {
    const fieldId = uniqueFieldConflict(err);
    if (fieldId) return NextResponse.json({ error: 'UNIQUE_FIELD_CONFLICT', fieldId }, { status: 409 });
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ tableId: string; rowId: string }> }
) {
  try {
    const { tableId: rawTableId, rowId } = await params;
    const access = await authorizeTable(req, rawTableId);
    if (!access.authenticated) return access.response;
    const { tableId } = access;
    const deleted = await db.transaction(async (tx) => {
      const [row] = await tx.update(schema.records).set({ deletedAt: new Date() })
        .where(and(eq(schema.records.id, rowId), eq(schema.records.tableId, tableId), isNull(schema.records.deletedAt)))
        .returning();
      if (row) {
        const fields = await tx.select().from(schema.fields)
          .where(and(eq(schema.fields.tableId, tableId), isNull(schema.fields.deletedAt)));
        await recordEvents(tx, access, 'rows.deleted', [{ before: row }], fields, req.nextUrl.searchParams.get('user_field_names') === 'true');
      }
      return row;
    });
    if (!deleted) return NextResponse.json({ error: 'ERROR_RECORD_NOT_FOUND' }, { status: 404 });
    return new NextResponse(null, { status: 204 });
  } catch (err: any) {
    const fieldId = uniqueFieldConflict(err);
    if (fieldId) return NextResponse.json({ error: 'UNIQUE_FIELD_CONFLICT', fieldId }, { status: 409 });
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
