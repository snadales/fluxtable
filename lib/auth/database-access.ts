import { NextRequest, NextResponse } from 'next/server';
import { and, eq, isNull } from 'drizzle-orm';
import { db, schema } from '@/db';
import { requireAuth, type AuthContext } from '@/lib/auth/auth-guard';
import { resolveTableId } from '@/lib/table-resolver';
import { actorFromIdentity } from '@/lib/audit/audit-helper';

export const workspaceRoles = ['viewer', 'editor', 'admin', 'owner'] as const;
export type WorkspaceRole = typeof workspaceRoles[number];
type User = NonNullable<AuthContext['user']>;
type Reader = Pick<typeof db, 'select'>;
const { workspaces, workspaceMembers, bases, tables } = schema;

export function hasRole(role: WorkspaceRole, minimum: WorkspaceRole) {
  return workspaceRoles.indexOf(role) >= workspaceRoles.indexOf(minimum);
}

function denied(status: number, error: string, message: string) {
  return { authenticated: false as const, response: NextResponse.json({ error, message }, { status }) };
}

const missing = () => denied(404, 'NOT_FOUND', 'Recurso no encontrado');
const forbidden = () => denied(403, 'TABLE_FORBIDDEN', 'No tienes permiso para esta operación');

// Un token solo concede acceso a datos. Nunca equivale a administración del workspace.
function effectiveRole(user: User, membership: WorkspaceRole | null): WorkspaceRole | null {
  if (user.isApiToken) {
    const mode = user.permissions?.mode;
    return mode === 'read_write' ? 'editor' : mode === 'read' ? 'viewer' : null;
  }
  if (user.role === 'superadmin') return 'owner';
  return user.role === 'member' && membership && workspaceRoles.includes(membership) ? membership : null;
}

async function scopeFor(user: User, minimum: WorkspaceRole, workspaceId?: string, reader: Reader = db) {
  if (user.isApiToken && (!user.workspaceId || user.permissions?.tables !== 'all' || minimum !== 'viewer')) {
    return forbidden();
  }
  const rows = await reader.select({ id: workspaces.id, role: workspaceMembers.role })
    .from(workspaces)
    .leftJoin(workspaceMembers, and(eq(workspaceMembers.workspaceId, workspaces.id), eq(workspaceMembers.userId, user.id)))
    .where(and(
      isNull(workspaces.deletedAt),
      workspaceId ? eq(workspaces.id, workspaceId) : undefined,
      user.isApiToken ? eq(workspaces.id, user.workspaceId!) : undefined,
      !user.isApiToken && user.role !== 'superadmin' ? eq(workspaceMembers.userId, user.id) : undefined,
    ));
  const roles = new Map<string, WorkspaceRole>();
  for (const row of rows) {
    const role = effectiveRole(user, row.role);
    if (role && hasRole(role, minimum)) roles.set(row.id, role);
  }
  if (workspaceId && !rows.length) return missing();
  if (!roles.size && (workspaceId || minimum !== 'viewer')) return forbidden();
  return { authenticated: true as const, ids: [...roles.keys()], roles, user };
}

// Permiso explícito y apagado por defecto: un token con `schema: true` puede crear tablas.
// No eleva su rol: borrar y administrar siguen exigiendo admin, que ningún token alcanza.
function canCreateTables(user: User) {
  const { mode, tables: allowed, schema: grant } = user.permissions ?? {};
  // `tables: 'all'`: un token acotado a una lista no podría usar la tabla que crea.
  return user.isApiToken && grant === true && mode === 'read_write' && allowed === 'all';
}

/** Solo para POST de tablas: workspaces donde se puede crear. Las personas necesitan admin, como antes. */
export async function authorizeTableCreation(req: NextRequest, baseId?: string) {
  const auth = await requireAuth(req);
  if (!auth.authenticated) return auth;
  // scopeFor limita a los tokens a 'viewer' en el ámbito de workspace; el permiso se comprueba aquí.
  const minimum: WorkspaceRole = canCreateTables(auth.user) ? 'viewer' : 'admin';
  if (baseId === undefined) return scopeFor(auth.user, minimum);
  if (!isUuid(baseId)) return missing();
  const [base] = await db.select({ workspaceId: bases.workspaceId }).from(bases)
    .where(and(eq(bases.id, baseId), isNull(bases.deletedAt)));
  if (!base) return missing();
  return scopeFor(auth.user, minimum, base.workspaceId);
}

export async function workspaceScope(req: NextRequest, minimum: WorkspaceRole, workspaceId?: string) {
  const auth = await requireAuth(req);
  if (!auth.authenticated) return auth;
  if (workspaceId !== undefined && !isUuid(workspaceId)) return missing();
  return scopeFor(auth.user, minimum, workspaceId);
}

export function isUuid(value: unknown): value is string {
  return typeof value === 'string' && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(value);
}

export async function authorizeWorkspace(user: User, id: string, minimum: WorkspaceRole, reader: Reader = db) {
  if (!isUuid(id)) return missing();
  const scope = await scopeFor(user, minimum, id, reader);
  if (!scope.authenticated) return scope;
  return { authenticated: true as const, workspaceId: scope.ids[0], role: scope.roles.get(scope.ids[0])! };
}

export async function authorizeBase(req: NextRequest, baseId: string, minimum: WorkspaceRole) {
  const auth = await requireAuth(req);
  if (!auth.authenticated) return auth;
  if (!isUuid(baseId)) return missing();
  const [base] = await db.select({ workspaceId: bases.workspaceId }).from(bases)
    .where(and(eq(bases.id, baseId), isNull(bases.deletedAt)));
  if (!base) return missing();
  return authorizeWorkspace(auth.user, base.workspaceId, minimum);
}

export async function authorizeTable(req: NextRequest, rawTableId: string,
  minimum: WorkspaceRole = ['GET', 'HEAD'].includes(req.method) ? 'viewer' : 'editor') {
  const auth = await requireAuth(req);
  if (!auth.authenticated) return auth;
  return tableAccess(auth.user, rawTableId, minimum);
}

export async function tableAccess(user: User, rawTableId: string, minimum: WorkspaceRole) {
  const tableId = await resolveTableId(rawTableId);
  if (!tableId) return missing();
  const [table] = await db.select({
    id: tables.id, legacyId: tables.legacyId, workspaceId: bases.workspaceId, role: workspaceMembers.role,
  }).from(tables)
    .innerJoin(bases, eq(tables.baseId, bases.id))
    .innerJoin(workspaces, eq(workspaces.id, bases.workspaceId))
    .leftJoin(workspaceMembers, and(eq(workspaceMembers.workspaceId, workspaces.id), eq(workspaceMembers.userId, user.id)))
    .where(and(eq(tables.id, tableId), isNull(tables.deletedAt), isNull(bases.deletedAt), isNull(workspaces.deletedAt)));
  if (!table) return missing();

  if (user.isApiToken) {
    const allowed = user.permissions?.tables;
    if (user.workspaceId !== table.workspaceId) return missing();
    if (allowed !== 'all' && !(Array.isArray(allowed) && allowed.some(id =>
      id === table.id || (table.legacyId !== null && String(id) === String(table.legacyId))))) return forbidden();
  }
  const role = effectiveRole(user, table.role);
  if (!role) return user.isApiToken ? forbidden() : missing();
  if (!hasRole(role, minimum)) return forbidden();
  return {
    authenticated: true as const, tableId: table.id, workspaceId: table.workspaceId, role, membershipRole: table.role,
    actor: actorFromIdentity(user),
  };
}
