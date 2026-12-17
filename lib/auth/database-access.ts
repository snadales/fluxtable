import { NextRequest, NextResponse } from 'next/server';
import { and, eq, isNull } from 'drizzle-orm';
import { db, schema } from '@/db';
import { requireAuth } from '@/lib/auth/auth-guard';
import { resolveTableId } from '@/lib/table-resolver';
import { actorFromIdentity } from '@/lib/audit/audit-helper';

export async function authorizeTable(req: NextRequest, rawTableId: string) {
  const auth = await requireAuth(req);
  if (!auth.authenticated) return auth;

  const tableId = await resolveTableId(rawTableId);
  const table = tableId && await db.select({
    id: schema.tables.id,
    workspaceId: schema.bases.workspaceId,
  }).from(schema.tables)
    .innerJoin(schema.bases, eq(schema.tables.baseId, schema.bases.id))
    .where(and(eq(schema.tables.id, tableId), isNull(schema.tables.deletedAt), isNull(schema.bases.deletedAt)))
    .limit(1).then(([row]) => row);

  if (!table) {
    return denied(404, 'TABLE_NOT_FOUND', 'Tabla no encontrada');
  }

  const { user } = auth;
  const write = req.method !== 'GET' && req.method !== 'HEAD';
  if (user.isApiToken) {
    const { tables, mode } = user.permissions ?? {};
    const tableAllowed = tables === 'all' || (Array.isArray(tables) && tables.some(
      (allowed) => String(allowed) === table.id || String(allowed) === rawTableId,
    ));
    if (user.workspaceId !== table.workspaceId || !tableAllowed ||
        (mode !== 'read_write' && (write || mode !== 'read'))) {
      return denied(403, 'TABLE_FORBIDDEN', 'El token no tiene permiso para esta operación');
    }
  } else if (user.role !== 'superadmin') {
    const member = await db.query.workspaceMembers.findFirst({
      where: and(eq(schema.workspaceMembers.workspaceId, table.workspaceId),
        eq(schema.workspaceMembers.userId, user.id)),
    });
    if (!member || (write && member.role === 'viewer')) {
      return denied(403, 'TABLE_FORBIDDEN', 'La sesión no tiene permiso para esta operación');
    }
  }
  return {
    authenticated: true as const,
    tableId: table.id,
    workspaceId: table.workspaceId,
    actor: actorFromIdentity(user),
  };
}

function denied(status: number, error: string, message: string) {
  return { authenticated: false as const, response: NextResponse.json({ error, message }, { status }) };
}
