import { and, asc, eq, or } from 'drizzle-orm';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { db, schema } from '@/db';
import { authorizeTable, hasRole, isUuid } from './auth/database-access';
import { emptyConfig, gridViewConfig, gridViewInput, viewName, viewPatch, viewScope } from './grid-view-config';

const { views, users, tables } = schema;
type Access = Extract<Awaited<ReturnType<typeof authorizeTable>>, { authenticated: true }>;
type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

const error = (message: string, status = 400) => NextResponse.json({ error: message }, { status });
const missing = () => error('Vista no encontrada.', 404);
const forbidden = () => error('No tienes permiso para modificar esta vista.', 403);
const conflict = () => error('Otra persona cambió esta vista.', 409);

function userId(access: Access) {
  return access.actor.actorType === 'user' ? access.actor.actorId : null;
}

function canWrite(access: Access, scope: 'shared' | 'personal') {
  return scope === 'personal' ? !!userId(access) : hasRole(access.role, 'editor');
}

async function list(reader: Pick<Transaction, 'select'>, access: Access, id?: string) {
  const owner = userId(access);
  const rows = await reader.select({
    id: views.id, name: views.name, type: views.type, scope: views.scope, config: views.config,
    isDefault: views.isDefault, isLocked: views.isLocked, updatedAt: views.updatedAt,
    editorName: users.name, order: views.order,
  }).from(views).leftJoin(users, eq(views.updatedBy, users.id))
    .where(and(eq(views.tableId, access.tableId), id ? eq(views.id, id) : undefined,
      or(eq(views.scope, 'shared'), owner ? eq(views.ownerId, owner) : undefined)))
    .orderBy(asc(views.order), asc(views.id));
  return rows.map(row => {
    const parsed = gridViewConfig.safeParse(row.config);
    if (parsed.success) return { ...row, config: parsed.data };
    // Una vista creada sin configuración equivale a la cuadrícula inicial.
    return { ...row, config: emptyConfig, invalidConfig: Object.keys(row.config ?? {}).length > 0 };
  });
}

export async function getViews(req: NextRequest, table: string) {
  const access = await authorizeTable(req, table, 'viewer');
  if (!access.authenticated) return access.response;
  return NextResponse.json(await list(db, access), {
    headers: { 'Cache-Control': 'private, no-store', 'X-View-User': userId(access) ?? '' },
  });
}

// Serializar cambios de orden, versión y vista predeterminada en la misma tabla.
async function write(req: NextRequest, table: string, action: (tx: Transaction, access: Access) => Promise<Response>) {
  const access = await authorizeTable(req, table, 'viewer');
  if (!access.authenticated) return access.response;
  return db.transaction(async tx => {
    await tx.select({ id: tables.id }).from(tables).where(eq(tables.id, access.tableId)).for('update');
    return action(tx, access);
  });
}

const duplicateInput = z.object({
  tableId: z.string().min(1), name: viewName, scope: viewScope.default('shared'),
}).strict();

export async function createView(req: NextRequest, table?: string, sourceId?: string) {
  const body = await req.json().catch(() => null);
  const duplicate = duplicateInput.safeParse(body);
  if (!table && (!duplicate.success || !isUuid(sourceId))) return error('Copia inválida.');
  return write(req, table ?? body.tableId, async (tx, access) => {
    const rows = await list(tx, access);
    const source = rows.find(row => row.id === sourceId);
    if (sourceId && !source) return missing();
    if (source && 'invalidConfig' in source && source.invalidConfig) return error('La configuración original es inválida.');
    const input = gridViewInput.safeParse(source
      ? { name: body.name, scope: body.scope, type: source.type, config: source.config } : body);
    if (!input.success) return error('Nombre o configuración de vista inválidos.');
    const { scope } = input.data;
    if (!canWrite(access, scope)) return forbidden();
    const group = rows.filter(row => row.scope === scope);
    const actor = userId(access);
    const [saved] = await tx.insert(views).values({
      ...input.data, tableId: access.tableId, createdBy: actor, updatedBy: actor,
      ownerId: scope === 'personal' ? actor : null,
      isDefault: scope === 'shared' && !group.some(row => row.isDefault),
      order: (group.at(-1)?.order ?? -1) + 1,
    }).returning({ id: views.id });
    return NextResponse.json((await list(tx, access, saved.id))[0], { status: 201 });
  });
}

export async function changeView(req: NextRequest, table: string, id: string) {
  const removing = req.method === 'DELETE';
  const input = removing ? null : viewPatch.safeParse(await req.json().catch(() => null));
  return write(req, table, async (tx, access) => {
    if (!isUuid(id)) return missing();
    const [row] = await list(tx, access, id);
    if (!row) return missing();
    if (!canWrite(access, row.scope)) return forbidden();
    if (input && !input.success) return error('Cambios de vista inválidos.');
    const { updatedAt, ...patch } = input?.data ?? {};
    const version = req.headers.get('if-match')?.replace(/^"|"$/g, '') ?? updatedAt;
    if (version && version !== row.updatedAt.toISOString()) return conflict();
    // Mantener PATCH v0 para clientes antiguos sin permitir sobrescribir una configuración v1.
    const legacy = patch.config && !('v' in patch.config) && patch.name &&
      (!('v' in row.config) || ('invalidConfig' in row && !row.invalidConfig)) && Object.keys(patch).length === 2;
    if (!removing && !version && !legacy) return error('Falta la versión de la vista.', 428);
    if (row.scope === 'personal' && (patch.isDefault || patch.isLocked !== undefined)) return forbidden();
    if (row.isLocked && (removing || patch.isLocked !== false || Object.keys(patch).length !== 1)) {
      return error('Desbloquea la vista antes de modificarla.', 423);
    }
    const where = and(eq(views.tableId, access.tableId), eq(views.id, row.id));
    if (removing) {
      await tx.delete(views).where(where);
      if (row.isDefault) {
        const next = (await list(tx, access)).find(view => view.scope === 'shared');
        if (next) await tx.update(views).set({ isDefault: true }).where(eq(views.id, next.id));
      }
      return new NextResponse(null, { status: 204 });
    }
    if (patch.isDefault && !row.isDefault) {
      await tx.update(views).set({ isDefault: false })
        .where(and(eq(views.tableId, access.tableId), eq(views.isDefault, true)));
    }
    await tx.update(views).set({
      ...patch, updatedBy: userId(access), updatedAt: new Date(Math.max(Date.now(), row.updatedAt.getTime() + 1)),
    }).where(where);
    return NextResponse.json((await list(tx, access, row.id))[0]);
  });
}

export async function reorderViews(req: NextRequest) {
  const input = z.object({
    tableId: z.string().min(1), scope: viewScope.default('shared'), ids: z.array(z.string().uuid()).min(1).max(1000),
  }).strict().safeParse(await req.json().catch(() => null));
  if (!input.success) return error('Orden inválido.');
  const { tableId, scope, ids } = input.data;
  return write(req, tableId, async (tx, access) => {
    if (!canWrite(access, scope)) return forbidden();
    const group = (await list(tx, access)).filter(view => view.scope === scope);
    const positions = new Map(ids.map((id, index) => [id, index]));
    if (positions.size !== ids.length || ids.length !== group.length || group.some(v => !positions.has(v.id))) {
      return error('La lista de vistas ha cambiado.', 409);
    }
    for (const view of group) {
      const order = positions.get(view.id)!;
      if (view.order !== order) await tx.update(views).set({ order }).where(eq(views.id, view.id));
    }
    return new NextResponse(null, { status: 204 });
  });
}
