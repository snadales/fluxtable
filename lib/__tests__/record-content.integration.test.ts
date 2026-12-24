// @vitest-environment node
import { beforeAll, afterAll, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { eq } from 'drizzle-orm';
import * as schema from '@/db/schema';
import { createTestDb } from '@/lib/auth/__tests__/pglite-db';

const state = vi.hoisted(() => ({ db: undefined as any, hooks: [] as any[], workspaceId: '' }));
vi.mock('@/db', async () => ({
  get db() { return state.db; },
  schema: await vi.importActual('@/db/schema'),
}));
vi.mock('@/lib/webhook-dispatcher', () => ({
  triggerTableWebhooks: (...args: unknown[]) => { state.hooks.push(args); },
}));
vi.mock('@/lib/auth/database-access', () => ({
  authorizeTable: async (_req: unknown, tableId: string) => ({
    authenticated: true, tableId, workspaceId: state.workspaceId,
    actor: { actorType: 'user', actorId: 'u', actorEmail: 'usuario@example.test', actorName: 'Prueba', agentClient: 'user' },
  }),
}));

import { POST } from '@/app/api/database/rows/table/[tableId]/route';
import { GET, PATCH } from '@/app/api/database/rows/table/[tableId]/[rowId]/route';

let client: { close(): Promise<void> };
let tableId: string;
let nameField: string;

beforeAll(async () => {
  const test = await createTestDb();
  state.db = test.db;
  client = test.client;
  const [workspace] = await test.db.insert(schema.workspaces).values({ name: 'W', slug: 'w' }).returning();
  state.workspaceId = workspace.id;
  const [base] = await test.db.insert(schema.bases).values({ workspaceId: workspace.id, name: 'B' }).returning();
  const [table] = await test.db.insert(schema.tables).values({ baseId: base.id, name: 'T' }).returning();
  tableId = table.id;
  const [field] = await test.db.insert(schema.fields).values({ tableId, name: 'Nombre', type: 'text' }).returning();
  nameField = field.id;
});
afterAll(async () => { await client?.close(); });

const request = (method: string, body?: unknown) => new NextRequest('http://test/api?user_field_names=true', {
  method, ...(body ? { body: JSON.stringify(body) } : {}),
});
const table = () => ({ params: Promise.resolve({ tableId }) });
const row = (rowId: string) => ({ params: Promise.resolve({ tableId, rowId }) });

describe('notas del registro', () => {
  it('guarda, lee y vacía sin tocar los datos ni avisar el texto a terceros', async () => {
    const created = await (await POST(request('POST', { Nombre: 'Uno' }), table())).json();
    expect(created).toMatchObject({ _content: null, _version: 1 });

    const patched = await PATCH(request('PATCH', { _content: 'mi nota', version: 1 }), row(created.id));
    expect(await patched.json()).toMatchObject({ Nombre: 'Uno', _content: 'mi nota', _version: 2 });
    const read = await (await GET(request('GET'), row(created.id))).json();
    expect(read._content).toBe('mi nota');
    const [stored] = await state.db.select().from(schema.records).where(eq(schema.records.id, created.id));
    expect(stored.data).toEqual({ [nameField]: 'Uno' });
    expect(state.hooks.length).toBeGreaterThan(0);
    expect(JSON.stringify(state.hooks.map((args) => args.slice(0, 4)))).not.toContain('mi nota');
    const logs = await state.db.select().from(schema.auditLogs);
    expect(logs.at(-1).changedFields).toEqual({ content: { old: null, new: 'mi nota' } });

    const emptied = await PATCH(request('PATCH', { content: '' }), row(created.id));
    expect((await emptied.json())._content).toBeNull();
  });

  it('acepta notas al crear y rechaza sobre el máximo o sin texto', async () => {
    const created = await (await POST(request('POST', { _content: 'inicial', _version: 9 }), table())).json();
    expect(created).toMatchObject({ _content: 'inicial', _version: 1 });
    const long = await PATCH(request('PATCH', { content: 'x'.repeat(100_001) }), row(created.id));
    expect([long.status, (await long.json()).error]).toEqual([400, 'CONTENT_TOO_LONG']);
    expect((await PATCH(request('PATCH', { _content: 5 }), row(created.id))).status).toBe(400);
  });

  it('un campo propio llamado «content» gana y las notas van en _content', async () => {
    const [field] = await state.db.insert(schema.fields).values({ tableId, name: 'content', type: 'text' }).returning();
    const created = await (await POST(request('POST', { content: 'celda', _content: 'nota' }), table())).json();
    expect(created).toMatchObject({ content: 'celda', _content: 'nota' });
    const [stored] = await state.db.select().from(schema.records).where(eq(schema.records.id, created.id));
    expect(stored.data).toEqual({ [field.id]: 'celda' });
  });
});

describe('autoría del registro', () => {
  it('la API entrega autor y fechas; editar no inventa el autor de un registro sin linaje', async () => {
    const created = await (await POST(request('POST', { Nombre: 'Dos' }), table())).json();
    expect(created).toMatchObject({ _created_by: 'user:Prueba', _updated_by: 'user:Prueba' });
    expect(Date.parse(created._created_at)).not.toBeNaN();
    expect(Date.parse(created._updated_at)).not.toBeNaN();

    const [old] = await state.db.insert(schema.records).values({ tableId, data: {} }).returning();
    const patched = await (await PATCH(request('PATCH', { Nombre: 'Tres' }), row(old.id))).json();
    expect(patched._created_by).toBeNull();
    expect(patched._actor_lineage.createdBy).toBeUndefined();
    expect(patched._actor_lineage.updatedBy.name).toBe('Prueba');
  });
});
