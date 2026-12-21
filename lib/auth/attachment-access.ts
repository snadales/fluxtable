import { and, eq, isNull } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { db } from '@/db';
import { fields, records } from '@/db/schema';
import type { AuthContext } from './auth-guard';
import { isUuid, tableAccess } from './database-access';

export function missingAttachment() {
  return NextResponse.json({ error: 'FILE_NOT_FOUND', message: 'Adjunto no encontrado' }, { status: 404 });
}

export async function authorizeAttachment(user: NonNullable<AuthContext['user']>, recordId: string,
  fieldId: string, minimum: 'viewer' | 'editor') {
  if (!isUuid(recordId) || !isUuid(fieldId)) return missingAttachment();
  const [row] = await db.select({ tableId: records.tableId }).from(records)
    .innerJoin(fields, eq(fields.tableId, records.tableId))
    .where(and(eq(records.id, recordId), isNull(records.deletedAt), eq(fields.id, fieldId),
      eq(fields.type, 'attachment'), isNull(fields.deletedAt)));
  if (!row) return missingAttachment();
  const access = await tableAccess(user, row.tableId, minimum);
  if (!access.authenticated) return access.response.status === 404 ? missingAttachment() : access.response;
}
