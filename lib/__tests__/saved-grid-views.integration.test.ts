import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { POST, GET } from '@/app/api/database/views/table/[tableId]/route';
import { PATCH } from '@/app/api/database/views/table/[tableId]/[viewId]/route';
import { createTestDb } from '@/lib/auth/__tests__/pglite-db';
import { bases, tables, workspaces } from '@/db/schema';

const state = vi.hoisted(() => ({ database: null as Awaited<ReturnType<typeof createTestDb>> | null }));
vi.mock('@/db', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/db')>();
  return {
    schema: original.schema,
    db: new Proxy({}, { get(_target, key) {
      const database = state.database!.db;
      const property = Reflect.get(database, key);
      return typeof property === 'function' ? property.bind(database) : property;
    } }),
  };
});
vi.mock('@/lib/auth/database-access', () => ({
  isUuid: () => true, hasRole: () => true,
  authorizeTable: vi.fn(async (req, tableId) => req.headers.has('authorization') ? {
    authenticated: true, tableId, role: 'editor', actor: { actorType: 'api_token' },
  } : { authenticated: false, response: new Response(null, { status: 401 }) }),
}));

const view = {
  name: 'Por aprobar',
  config: {
    filters: [{ id: 'estado', fieldId: 'estado', operator: 'equal', value: 'por_aprobar' }],
    sorts: [{ id: 'puntaje_cola', fieldId: 'puntaje_cola', direction: 'desc' }],
    hiddenFieldIds: ['borrador'],
  },
};

let tableId: string;
let otherTableId: string;

function request(method: string, body?: unknown, authenticated = true) {
  return new NextRequest('http://localhost/api/database/views/table/fixture', {
    method,
    headers: authenticated ? { authorization: 'fixture' } : {},
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

beforeAll(async () => {
  state.database = await createTestDb();
  const db = state.database.db;
  const [workspace] = await db.insert(workspaces).values({ name: 'Pruebas', slug: 'vistas-prueba' }).returning();
  const [base] = await db.insert(bases).values({ name: 'Pruebas', workspaceId: workspace.id }).returning();
  const [source, other] = await db.insert(tables).values([
    { name: 'Conversaciones', baseId: base.id }, { name: 'Otra tabla', baseId: base.id },
  ]).returning();
  tableId = source.id;
  otherTableId = other.id;
}, 20_000);

afterAll(async () => { await state.database?.client.close(); });

describe('vistas guardadas de grilla', () => {
  it('guarda Por aprobar, recupera la configuración y permite actualizarla dentro de su tabla', async () => {
    const params = Promise.resolve({ tableId });
    const created = await POST(request('POST', view), { params });
    expect(created.status).toBe(201);
    const { id } = await created.json();
    const afterReload = await GET(request('GET'), { params });
    expect(await afterReload.json()).toMatchObject([{ id, ...view, scope: 'shared', isDefault: true }]);

    const edited = { ...view, config: { ...view.config, hiddenFieldIds: ['borrador', 'fecha'] } };
    const crossTable = await PATCH(request('PATCH', edited), {
      params: Promise.resolve({ tableId: otherTableId, viewId: id }),
    });
    expect(crossTable.status).toBe(404);
    expect((await PATCH(request('PATCH', edited), {
      params: Promise.resolve({ tableId, viewId: id }),
    })).status).toBe(200);
    expect(await (await GET(request('GET'), { params })).json()).toMatchObject([{ id, ...edited }]);
  });

  it('rechaza entradas mal formadas y exige autorización', async () => {
    const params = Promise.resolve({ tableId });
    expect((await POST(request('POST', view, false), { params })).status).toBe(401);
    expect((await GET(request('GET', undefined, false), { params })).status).toBe(401);
    expect((await POST(request('POST', { ...view, config: { filters: [{}] } }), { params })).status).toBe(400);
  });
});
