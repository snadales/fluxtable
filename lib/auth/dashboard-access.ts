/**
 * Acceso a dashboards con BD (#54): resuelve el dashboard, el share del actor y sus capacidades.
 * Las reglas viven en `dashboard-permissions.ts` (puras).
 */
import { NextResponse } from 'next/server';
import { and, asc, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import { db } from '@/db';
import { hasRole, isUuid, type WorkspaceRole } from './database-access';
import { biDashboards, biCards, biFolders, dashboardShares, workspaceMembers, workspaces } from '@/db/schema';
import {
  Actor,
  DashboardCapabilities,
  ShareRole,
  computeCapabilities,
  normalizeEmail,
} from './dashboard-permissions';

export type DashboardRow = typeof biDashboards.$inferSelect;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Busca por UUID o por código (D001). Un valor que no es ninguno de los dos devuelve null sin consultar. */
export async function findDashboard(idOrCode: string): Promise<DashboardRow | null> {
  const key = String(idOrCode || '').trim();
  if (!key) return null;
  const where = UUID_RE.test(key) ? eq(biDashboards.id, key) : eq(biDashboards.code, key);
  const found = await db.query.biDashboards.findFirst({ where });
  return found ?? null;
}

export async function getShareRole(dashboardId: string, email: string): Promise<ShareRole | null> {
  const e = normalizeEmail(email);
  if (!e || e.startsWith('token:')) return null;
  const share = await db.query.dashboardShares.findFirst({
    where: and(eq(dashboardShares.dashboardId, dashboardId), eq(dashboardShares.email, e)),
  });
  return (share?.role as ShareRole) ?? null;
}

/** Alcance de un token dentro de su propio workspace. */
function tokenRole(actor: Actor): WorkspaceRole | null {
  const { mode, tables } = actor.permissions ?? {};
  if (mode === 'read_write') return tables === 'all' ? 'editor' : 'viewer';
  return mode === 'read' ? 'viewer' : null;
}

const isToken = (actor: Actor) => actor.isApiToken || actor.role === 'api_token';

/** Rol del actor en un workspace; `null` si no pertenece (o el workspace está eliminado). */
export async function workspaceRoleOf(actor: Actor, workspaceId: string): Promise<WorkspaceRole | null> {
  if (!isUuid(workspaceId)) return null;
  if (isToken(actor) && actor.workspaceId !== workspaceId) return null;
  const [workspace] = await db.select({ id: workspaces.id }).from(workspaces)
    .where(and(eq(workspaces.id, workspaceId), isNull(workspaces.deletedAt)));
  if (!workspace) return null;
  if (isToken(actor)) return tokenRole(actor);
  if (actor.role === 'superadmin') return 'owner';
  if (actor.role !== 'member' || !isUuid(actor.id)) return null;
  const [membership] = await db.select({ role: workspaceMembers.role }).from(workspaceMembers)
    .where(and(eq(workspaceMembers.workspaceId, workspaceId), eq(workspaceMembers.userId, actor.id)));
  return membership?.role ?? null;
}

/** Workspaces (no eliminados) donde el actor tiene al menos `minimum`, el más antiguo primero. */
export async function workspaceIdsFor(actor: Actor, minimum: WorkspaceRole): Promise<string[]> {
  const all = await db.select({ id: workspaces.id }).from(workspaces)
    .where(isNull(workspaces.deletedAt)).orderBy(asc(workspaces.createdAt));
  const ids: string[] = [];
  for (const { id } of all) {
    const role = await workspaceRoleOf(actor, id);
    if (role && hasRole(role, minimum)) ids.push(id);
  }
  return ids;
}

export async function getCapabilities(
  actor: Actor,
  dashboard: Pick<DashboardRow, 'id' | 'workspaceId'>
): Promise<{ caps: DashboardCapabilities; workspaceRole: WorkspaceRole | null }> {
  const workspaceRole = await workspaceRoleOf(actor, dashboard.workspaceId);
  let shareRole = isToken(actor) ? null : await getShareRole(dashboard.id, actor.email);
  // En un workspace eliminado solo conservan acceso el propietario y el superadmin.
  if (shareRole && shareRole !== 'propietario' && actor.role !== 'superadmin') {
    const [live] = await db.select({ id: workspaces.id }).from(workspaces)
      .where(and(eq(workspaces.id, dashboard.workspaceId), isNull(workspaces.deletedAt)));
    if (!live) shareRole = null;
  }
  return { caps: computeCapabilities(actor, shareRole, workspaceRole), workspaceRole };
}

/**
 * IDs de dashboards visibles para el actor. `null` = todos (superadmin).
 */
export async function visibleDashboardIds(actor: Actor): Promise<string[] | null> {
  if (isToken(actor)) {
    if (!actor.workspaceId || !(await workspaceRoleOf(actor, actor.workspaceId))) return [];
    const own = await db.select({ id: biDashboards.id }).from(biDashboards)
      .where(eq(biDashboards.workspaceId, actor.workspaceId));
    return own.map((d) => d.id);
  }
  if (actor.role === 'superadmin') return null;
  if (actor.role !== 'member' && actor.role !== 'shared') return [];

  const member = actor.role === 'member' ? await workspaceIdsFor(actor, 'viewer') : [];
  const shared = await db.select({ id: biDashboards.id }).from(dashboardShares)
    .innerJoin(biDashboards, eq(biDashboards.id, dashboardShares.dashboardId))
    .innerJoin(workspaces, eq(workspaces.id, biDashboards.workspaceId))
    .where(and(
      eq(dashboardShares.email, normalizeEmail(actor.email)),
      or(isNull(workspaces.deletedAt), eq(dashboardShares.role, 'propietario')),
    ));
  const own = member.length
    ? await db.select({ id: biDashboards.id }).from(biDashboards).where(inArray(biDashboards.workspaceId, member))
    : [];
  return [...new Set([...own, ...shared].map((d) => d.id))];
}

export function notFound() {
  // 404 (no 403) para no revelar que el dashboard existe.
  return NextResponse.json({ error: 'NOT_FOUND', message: 'Dashboard no encontrado' }, { status: 404 });
}

export function forbidden(message = 'No tienes permiso para esta acción') {
  return NextResponse.json({ error: 'FORBIDDEN', message }, { status: 403 });
}

/**
 * Carga dashboard + capacidades y exige una capacidad. Sin `canView` responde 404.
 */
export async function authorizeDashboard(
  actor: Actor,
  idOrCode: string,
  need: 'view' | 'edit' | 'delete' | 'share'
): Promise<
  | { ok: true; dashboard: DashboardRow; caps: DashboardCapabilities; workspaceRole: WorkspaceRole | null }
  | { ok: false; response: NextResponse }
> {
  const dashboard = await findDashboard(idOrCode);
  if (!dashboard) return { ok: false, response: notFound() };
  const { caps, workspaceRole } = await getCapabilities(actor, dashboard);
  if (!caps.canView) return { ok: false, response: notFound() };
  const allowed =
    need === 'view' ||
    (need === 'edit' && caps.canEdit) ||
    (need === 'delete' && caps.canDelete) ||
    (need === 'share' && caps.canShare);
  if (!allowed) {
    const messages = {
      edit: 'Tu acceso a este dashboard es de solo lectura',
      delete: 'No puedes borrar este dashboard',
      share: 'No puedes compartir este dashboard',
    } as const;
    return { ok: false, response: forbidden(messages[need as keyof typeof messages]) };
  }
  return { ok: true, dashboard, caps, workspaceRole };
}

/** Igual que `authorizeDashboard` pero a partir de una tarjeta. Tarjetas sin dashboard: solo superadmin. */
export async function authorizeCard(actor: Actor, cardId: string, need: 'view' | 'edit') {
  const found = UUID_RE.test(String(cardId || ''))
    ? await db.query.biCards.findFirst({
        where: eq(biCards.id, cardId),
        extras: { queryKind: sql<string>`jsonb_typeof(${biCards.queryConfigJson})`.as('query_kind') },
      })
    : undefined;
  if (!found) {
    return {
      ok: false as const,
      response: NextResponse.json({ error: 'NOT_FOUND', message: 'Tarjeta no encontrada' }, { status: 404 }),
    };
  }
  // Drizzle convierte en objeto un texto guardado como JSON: aquí se conserva como texto para que
  // ninguna comprobación lo tome por una consulta válida (#191).
  const { queryKind, ...row } = found;
  const card = queryKind === 'object' ? row : { ...row, queryConfigJson: JSON.stringify(row.queryConfigJson) as unknown as typeof row.queryConfigJson };
  if (!card.dashboardId) {
    if (actor.isApiToken || actor.role !== 'superadmin') {
      return {
        ok: false as const,
        response: NextResponse.json({ error: 'NOT_FOUND', message: 'Tarjeta no encontrada' }, { status: 404 }),
      };
    }
    return { ok: true as const, card, workspaceId: undefined, workspaceRole: 'owner' as WorkspaceRole | null };
  }
  const auth = await authorizeDashboard(actor, card.dashboardId, need);
  if (!auth.ok) {
    if (auth.response.status === 404) {
      return {
        ok: false as const,
        response: NextResponse.json({ error: 'NOT_FOUND', message: 'Tarjeta no encontrada' }, { status: 404 }),
      };
    }
    return auth;
  }
  return { ok: true as const, card, workspaceId: auth.dashboard.workspaceId as string | undefined, caps: auth.caps, workspaceRole: auth.workspaceRole };
}

export async function countOwners(dashboardId: string): Promise<number> {
  const rows = await db
    .select({ id: dashboardShares.id })
    .from(dashboardShares)
    .where(and(eq(dashboardShares.dashboardId, dashboardId), eq(dashboardShares.role, 'propietario')));
  return rows.length;
}

export async function dashboardsByIds(ids: string[]) {
  if (ids.length === 0) return [];
  return db.query.biDashboards.findMany({ where: inArray(biDashboards.id, ids) });
}

/** Convierte el usuario autenticado (auth-guard) en el actor que usan las reglas de permisos. */
export function actorOf(user: {
  id: string; email: string; role: string; isApiToken?: boolean;
  workspaceId?: string; permissions?: Record<string, unknown>;
}): Actor {
  return {
    id: user.id, email: user.email, role: user.role, isApiToken: Boolean(user.isApiToken),
    workspaceId: user.workspaceId, permissions: user.permissions,
  };
}

// Compartir por correo y publicar son permisos independientes. Incluso un
// superadmin necesita membresía real para publicar datos del workspace.
export async function publicationAccess(actor: Actor, workspaceId: string) {
  if (actor.isApiToken || !['member', 'superadmin'].includes(actor.role)) return 403;
  const [membership] = await db.select({ role: workspaceMembers.role }).from(workspaceMembers)
    .innerJoin(workspaces, eq(workspaces.id, workspaceMembers.workspaceId))
    .where(and(eq(workspaces.id, workspaceId), eq(workspaceMembers.userId, actor.id), isNull(workspaces.deletedAt)));
  if (!membership) return 404;
  return hasRole(membership.role, 'editor') ? 200 : 403;
}

/**
 * Workspace donde crear un dashboard o carpeta: el pedido, el del contenedor (carpeta) o el primero
 * donde el actor es editor. Sin pertenencia responde 404; sin permiso, 403.
 */
export async function creationWorkspace(
  actor: Actor,
  requested: unknown,
  containerWorkspaceId?: string
): Promise<{ ok: true; workspaceId: string } | { ok: false; response: NextResponse }> {
  const wanted = typeof requested === 'string' && requested ? requested : containerWorkspaceId;
  if (!wanted) {
    const [first] = await workspaceIdsFor(actor, 'editor');
    return first
      ? { ok: true, workspaceId: first }
      : { ok: false, response: forbidden('No tienes permiso para crear en ningún workspace') };
  }
  const role = await workspaceRoleOf(actor, wanted);
  if (!role) {
    return { ok: false, response: NextResponse.json({ error: 'NOT_FOUND', message: 'Workspace no encontrado' }, { status: 404 }) };
  }
  if (!hasRole(role, 'editor')) return { ok: false, response: forbidden('Tu acceso a este workspace es de solo lectura') };
  return { ok: true, workspaceId: wanted };
}

/** Carpeta por ID, solo si el actor pertenece a su workspace. */
export async function findFolder(actor: Actor, id: unknown) {
  if (!isUuid(id)) return null;
  const folder = await db.query.biFolders.findFirst({ where: eq(biFolders.id, id) });
  return folder && (await workspaceRoleOf(actor, folder.workspaceId)) ? folder : null;
}

export function foreignContainer() {
  return NextResponse.json(
    { error: 'BAD_REQUEST', message: 'La carpeta o base no pertenece al workspace' },
    { status: 400 }
  );
}
