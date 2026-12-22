import { and, eq, isNull } from 'drizzle-orm';
import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/db';
import { comments, records } from '@/db/schema';
import { requireAuth } from './auth-guard';
import { actorOf, authorizeCard, authorizeDashboard, forbidden } from './dashboard-access';
import { hasRole, isUuid, tableAccess } from './database-access';

type Target = Pick<typeof comments.$inferSelect, 'targetId' | 'targetType'>;
const missing = () => NextResponse.json({ error: 'Comentario o destino no encontrado' }, { status: 404 });

export async function authorizeComment(req: NextRequest, { targetType, targetId }: Target) {
  const auth = await requireAuth(req);
  if (!auth.authenticated) return auth.response;
  const { user } = auth;
  if (user.isApiToken) return forbidden('Se requiere una sesión de usuario');
  const write = req.method !== 'GET';
  if (targetType === 'dashboard' || targetType === 'card') {
    const actor = actorOf(user);
    const need = write ? 'edit' : 'view';
    const access = targetType === 'dashboard'
      ? await authorizeDashboard(actor, targetId, need)
      : await authorizeCard(actor, targetId, need);
    if (!access.ok) return access.response;
    return { user, moderate: user.role === 'superadmin' || Boolean(access.caps?.canManageShares) };
  }

  let tableId = targetId;
  if (targetType === 'row') {
    if (!isUuid(targetId)) return missing();
    const [record] = await db.select({ tableId: records.tableId }).from(records)
      .where(and(eq(records.id, targetId), isNull(records.deletedAt)));
    if (!record) return missing();
    tableId = record.tableId;
  } else if (targetType !== 'table') return missing();

  const access = await tableAccess(user, tableId, write ? 'editor' : 'viewer');
  if (!access.authenticated) return access.response;
  return { user, moderate: hasRole(access.role, 'admin') };
}

export async function authorizeCommentChange(req: NextRequest, id: string, editContent: boolean) {
  if (!isUuid(id)) return missing();
  const comment = await db.query.comments.findFirst({ where: eq(comments.id, id) });
  if (!comment) return missing();
  const access = await authorizeComment(req, comment);
  if (access instanceof NextResponse) return access;
  // Un moderador puede resolver o eliminar, pero nunca reescribir el texto de otra persona.
  if (comment.userId !== access.user.id && (editContent || !access.moderate)) {
    return forbidden('No puedes modificar este comentario');
  }
}
