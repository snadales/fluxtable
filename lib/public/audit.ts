import { logAuditAction, actorFromIdentity } from '@/lib/audit/audit-helper';
import type { AuthContext } from '@/lib/auth/auth-guard';

type User = NonNullable<AuthContext['user']>;

/**
 * Registra quién crea, regenera o revoca un enlace público (usuario o token de API).
 * Nunca incluye el token público ni su huella. Para dashboards no hay tabla: se usa el id del dashboard.
 */
export function auditPublicLink(req: Request, user: User, event: {
  workspaceId: string; tableId: string; linkId: string; kind: 'view' | 'dashboard' | 'ical';
  resourceId: string; operation: 'create' | 'rotate' | 'revoke'; expiresAt?: Date | null;
}) {
  return logAuditAction({
    workspaceId: event.workspaceId, tableId: event.tableId, recordId: event.linkId,
    action: event.operation === 'create' ? 'create' : event.operation === 'revoke' ? 'delete' : 'update',
    actor: actorFromIdentity(user),
    changedFields: { publicLink: { old: null, new: {
      operation: event.operation, kind: event.kind, resourceId: event.resourceId,
      expiresAt: event.expiresAt?.toISOString() ?? null } } },
    ipAddress: req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || undefined,
    userAgent: req.headers.get('user-agent') ?? undefined,
  });
}
