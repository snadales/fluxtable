import { NextRequest, NextResponse } from 'next/server';
import { db, schema } from '@/db';
import { and, eq, isNotNull, isNull } from 'drizzle-orm';
import { authorizeTable } from '@/lib/auth/database-access';
import { changedRecordFields, restoredRecordData } from '@/lib/record-policy';
import { uniqueFieldConflict } from '@/lib/unique-field-conflict';

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;

    const record = await db.query.records.findFirst({
      columns: { tableId: true },
      where: and(eq(schema.records.id, id), isNotNull(schema.records.deletedAt)),
    });
    if (!record) return NextResponse.json({ error: 'ELEMENTO_NO_ENCONTRADO' }, { status: 404 });
    const access = await authorizeTable(req, record.tableId);
    if (!access.authenticated) return access.response;
    if (access.actor.actorType !== 'user') return NextResponse.json({ error: 'HUMAN_RESTORE_REQUIRED' }, { status: 403 });

    const restored = await db.transaction(async (tx) => {
      const [before] = await tx.select().from(schema.records).where(and(
        eq(schema.records.id, id), eq(schema.records.tableId, access.tableId), isNotNull(schema.records.deletedAt),
      )).for('update');
      if (!before) return;
      const fields = await tx.select().from(schema.fields)
        .where(and(eq(schema.fields.tableId, access.tableId), isNull(schema.fields.deletedAt)));
      const data = restoredRecordData(fields, before.data);
      const [after] = await tx.update(schema.records).set({
        data, deletedAt: null, updatedAt: new Date(), version: before.version + 1,
      }).where(eq(schema.records.id, id)).returning();
      await tx.insert(schema.auditLogs).values({
        tableId: access.tableId, workspaceId: access.workspaceId, recordId: id, action: 'restore',
        actorType: access.actor.actorType, actorId: access.actor.actorId, actorEmail: access.actor.actorEmail,
        changedFields: changedRecordFields(before.data, data),
      });
      return after;
    });

    if (!restored) {
      return NextResponse.json({ error: 'ELEMENTO_NO_ENCONTRADO' }, { status: 404 });
    }

    return NextResponse.json({
      message: 'Registro restaurado con éxito',
      record: restored,
    });
  } catch (err: any) {
    const fieldId = uniqueFieldConflict(err);
    if (fieldId) return NextResponse.json({ error: 'UNIQUE_FIELD_CONFLICT', fieldId }, { status: 409 });
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
