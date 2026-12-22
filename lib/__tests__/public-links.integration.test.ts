import { createHash, randomUUID } from 'node:crypto';
import { NextRequest } from 'next/server';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import * as s from '@/db/schema';
import { createTestDb } from '@/lib/auth/__tests__/pglite-db';
import * as manage from '@/app/api/database/views/[viewId]/public/route';

const state = vi.hoisted(() => ({ database: null as Awaited<ReturnType<typeof createTestDb>> | null }));
vi.mock('@/db', async () => ({
  schema: await vi.importActual('@/db/schema'),
  get db() { return state.database!.db; },
}));
const db = () => state.database!.db;
const viewId = randomUUID(), tableId = randomUUID(), other = randomUUID();
const title = randomUUID(), hidden = randomUUID(), amount = randomUUID(), file = randomUUID();
const context = <T>(params: T) => ({ params: Promise.resolve(params) });
const apiKey = randomUUID();
function request(method: 'POST' | 'GET' | 'DELETE', body?: unknown, who = 'editor', id = viewId) {
  return manage[method](new NextRequest('https://app.test/api/database/views/' + id + '/public', {
    method, body: JSON.stringify(body), headers: who === 'api' ? { authorization: 'Bearer ' + apiKey }
      : { cookie: 'fluxtable_session=' + who },
  }), context({ viewId: id }));
}
async function publish(body = {}) {
  const result = await request('POST', body);
  expect(result.status).toBe(201);
  return result.json();
}

beforeAll(async () => {
  state.database = await createTestDb();
  const [ws] = await db().insert(s.workspaces).values({ slug: 'uno', name: 'Uno' }).returning();
  const [base] = await db().insert(s.bases).values({ workspaceId: ws.id, name: 'Base' }).returning();
  await db().insert(s.tables).values({ baseId: base.id, id: tableId, name: 'Prueba' });
  await db().insert(s.fields).values([
    { tableId, id: title, name: 'Cliente', type: 'text', order: 1 },
    { tableId, id: hidden, name: 'Privado', type: 'text' },
    { tableId, id: amount, name: 'Avance', type: 'number', options: { format: 'percent' }, order: 2 },
    { tableId, name: 'Interno', type: 'text', options: { sensitive: true } },
    { tableId, id: file, name: 'Archivo', type: 'attachment', order: 3 },
  ]);
  await db().insert(s.views).values([
    { tableId, id: viewId, name: 'Ventas', config: {
      filters: [{ id: 'uno', fieldId: 'Privado', operator: 'equal', value: 'confidencial' }],
      hiddenFieldIds: ['Privado'], sorts: [{ id: 'orden', fieldId: amount, direction: 'desc' }],
    } },
    { tableId, id: other, name: 'Otra' },
  ]);
  for (const role of ['owner', 'admin', 'editor', 'viewer', 'externo', 'shared', 'superadmin'] as const) {
    const [user] = await db().insert(s.users).values({ email: role + '@example.test',
      role: role === 'superadmin' || role === 'shared' ? role : 'member' }).returning();
    await db().insert(s.sessions).values({ userId: user.id, sessionToken: role, expiresAt: new Date(Date.now() + 600000) });
    if (role !== 'externo' && role !== 'shared' && role !== 'superadmin') {
      await db().insert(s.workspaceMembers).values({ userId: user.id, workspaceId: ws.id, role });
    }
  }
  await db().insert(s.apiTokens).values({ name: 'API', workspaceId: ws.id, prefix: apiKey.slice(0, 8),
    tokenHash: createHash('sha256').update(apiKey).digest('hex'), permissions: { mode: 'read_write', tables: 'all' } });
}, 30000);
afterAll(async () => { vi.unstubAllEnvs(); await state.database?.client.close(); });

it.each(['owner', 'admin', 'editor'])('%s crea, lista, rota y revoca sin recuperar el token', async role => {
  const res = await request('POST', { expiresInDays: 7, hiddenFieldIds: [amount] }, role);
  expect(res.status).toBe(201);
  const { link, url } = await res.json();
  expect(link.settings.fieldIds).toEqual([title, file]);
  expect(Date.parse(link.expiresAt) - Date.now()).toBeGreaterThan(6 * 86400000);
  const [stored] = await db().select().from(s.publicLinks).where(eq(s.publicLinks.id, link.id));
  expect(stored.tokenHash).toBe(createHash('sha256').update(url.slice(3)).digest('hex'));
  const listing = await (await request('GET', undefined, role)).json();
  expect(listing.links).toContainEqual(link);
  expect(JSON.stringify(listing)).not.toContain(url.slice(3));
  expect(JSON.stringify(listing)).not.toContain(stored.tokenHash);
  const target = { linkId: link.id };
  expect((await request('DELETE', target, role, other)).status).toBe(404);
  expect((await (await request('POST', target, role)).json()).url).not.toBe(url);
  expect((await request('DELETE', target, role)).status).toBe(204);
  expect((await request('POST', target, role)).status).toBe(404);
});

it.each([['viewer', 403], ['externo', 404], ['shared', 403], ['api', 403], ['superadmin', 404], ['nadie', 401]] as const)(
  'deniega la gestión a %s', async (role, status) => {
    for (const method of ['GET', 'POST', 'DELETE'] as const) {
      expect((await request(method, method === 'GET' ? undefined : {}, role)).status).toBe(status);
    }
  });

it('rechaza opciones inválidas y proyecciones vacías', async () => {
  for (const body of [{ expiresInDays: 1 }, { fieldIds: [hidden] }, { allowExport: 'sí' }, { token: 'x' }]) {
    expect((await request('POST', body)).status).toBe(400);
  }
});
