import { isColumnCopy, restoreColumn } from '@/lib/convert-column';
import { NextRequest, NextResponse } from 'next/server';
import { db, schema } from '@/db';
import { eq, and, isNull } from 'drizzle-orm';

import { authorizeTable } from '@/lib/auth/database-access';
import { restoredRecordData } from '@/lib/record-policy';
import { uniqueFieldConflict } from '@/lib/unique-field-conflict';

interface RouteContext {
  params: Promise<{ snapshotId: string }>;
}

export async function POST(req: NextRequest, context: RouteContext) {
  try {
    const { snapshotId } = await context.params;
    const snapshot = await db.query.snapshots.findFirst({
      where: eq(schema.snapshots.id, snapshotId as any),
    });

    if (!snapshot || !snapshot.data) {
      return NextResponse.json({ error: 'SNAPSHOT_NOT_FOUND' }, { status: 404 });
    }

    const { records: savedRecords } = snapshot.data;
    const tableId = snapshot.tableId;

    if (!tableId) {
      return NextResponse.json({ error: 'INVALID_SNAPSHOT_DATA', message: 'No hay tableId asociado' }, { status: 400 });
    }

    if (isColumnCopy(snapshot.data)) return await restoreColumn(req, snapshot, snapshot.data);
    const access = await authorizeTable(req, tableId, 'admin');
    if (!access.authenticated) return access.response;
    if (access.actor.actorType !== 'user') return NextResponse.json({ error: 'HUMAN_RESTORE_REQUIRED' }, { status: 403 });

    const restoredCount = await db.transaction(async (tx) => {
      await tx.update(schema.records).set({ deletedAt: new Date() })
        .where(and(eq(schema.records.tableId, access.tableId), isNull(schema.records.deletedAt)));
      const fields = await tx.select().from(schema.fields)
        .where(and(eq(schema.fields.tableId, access.tableId), isNull(schema.fields.deletedAt)));
      const rows = Array.isArray(savedRecords) ? savedRecords : [];
      if (rows.length) await tx.insert(schema.records).values(rows.map((row: any) => ({
        tableId: access.tableId, order: row.order || 1, version: (row.version || 1) + 1, data: restoredRecordData(fields, row.data || {}), content: row.content ?? null,
      })));
      return rows.length;
    });

    return NextResponse.json({
      success: true,
      message: `Tabla restaurada exitosamente desde '${snapshot.name}'`,
      restoredCount,
    });
  } catch (err: any) {
    const fieldId = uniqueFieldConflict(err);
    if (fieldId) return NextResponse.json({ error: 'UNIQUE_FIELD_CONFLICT', fieldId }, { status: 409 });
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
