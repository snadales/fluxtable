// @vitest-environment node
import { beforeAll, afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import * as schema from '@/db/schema';
import { createTestDb } from '@/lib/auth/__tests__/pglite-db';

const state = vi.hoisted(() => ({ db: undefined as any, workspaceId: '' }));
vi.mock('@/db', async () => ({
  get db() { return state.db; },
  schema: await vi.importActual('@/db/schema'),
}));
vi.mock('@/lib/webhook-dispatcher', () => ({ triggerTableWebhooks: () => {} }));
vi.mock('@/lib/auth/database-access', () => ({
  authorizeTable: async (_req: unknown, tableId: string) => ({
    authenticated: true, tableId, workspaceId: state.workspaceId,
    actor: { actorType: 'user', actorId: 'u', actorEmail: 'usuario@example.test', actorName: 'Prueba', agentClient: 'user' },
  }),
}));

import { POST } from '@/app/api/database/rows/table/[tableId]/route';
import { PATCH } from '@/app/api/database/rows/table/[tableId]/[rowId]/route';
import { POST as BATCH_POST, PATCH as BATCH_PATCH } from '@/app/api/database/rows/table/[tableId]/batch/route';

let client: { close(): Promise<void> };
let tableId: string;

beforeAll(async () => {
  const test = await createTestDb();
  state.db = test.db;
  client = test.client;
  const [workspace] = await test.db.insert(schema.workspaces).values({ name: 'W', slug: 'w' }).returning();
  state.workspaceId = workspace.id;
  const [base] = await test.db.insert(schema.bases).values({ workspaceId: workspace.id, name: 'B' }).returning();
  const [table] = await test.db.insert(schema.tables).values({ baseId: base.id, name: 'T' }).returning();
  tableId = table.id;
  await test.db.insert(schema.fields).values({ tableId, name: 'Cantidad', type: 'number' });
});
afterAll(async () => { await client?.close(); });
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

const request = (method: string, body: unknown) =>
  new NextRequest('http://test/api?user_field_names=true', { method, body: JSON.stringify(body) });
const table = () => ({ params: Promise.resolve({ tableId }) });
const row = (rowId: string) => ({ params: Promise.resolve({ tableId, rowId }) });
const stored = async () => (await state.db.select().from(schema.records))
  .map((r: { id: string; data: unknown; version: number }) => [r.id, r.data, r.version]).sort();
const seed = async () => (await (await POST(request('POST', { Cantidad: 1 }), table())).json()).id as string;

const writes: [string, (id: string) => Promise<Response>, number | undefined][] = [
  ['crear', () => POST(request('POST', { Cantidad: 'abc' }), table()), undefined],
  ['editar', (id) => PATCH(request('PATCH', { Cantidad: 'abc' }), row(id)), undefined],
  ['crear en lote', () => BATCH_POST(request('POST', { items: [{ Cantidad: 2 }, { Cantidad: 'abc' }] }), table()), 1],
  ['editar en lote', (id) => BATCH_PATCH(request('PATCH', { items: [{ id, Cantidad: 2 }, { id, Cantidad: 'abc' }] }), table()), 1],
];

describe.each(writes)('%s', (_name, write, index) => {
  it('en enforce responde 400 con code y field y no cambia la base', async () => {
    const id = await seed();
    const before = await stored();
    vi.stubEnv('FLUXTABLE_VALIDATION_MODE', 'enforce');
    const response = await write(id);
    expect(response.status).toBe(400);
    const body = await response.json();
    expect(body).toMatchObject({ code: 'INVALID_NUMBER', field: 'Cantidad' });
    expect(body.index).toBe(index);
    expect(await stored()).toEqual(before);
  });

  it.each(['', 'warn', 'ENFORCE'])('con modo «%s» guarda y registra sin el valor', async (mode) => {
    const id = await seed();
    vi.stubEnv('FLUXTABLE_VALIDATION_MODE', mode);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect((await write(id)).status).toBeLessThan(300);
    expect(warn).toHaveBeenCalledTimes(1);
    const line = String(warn.mock.calls[0][0]);
    expect(JSON.parse(line)).toMatchObject({ tableId, code: 'INVALID_NUMBER' });
    expect(line).not.toContain('abc');
  });
});
