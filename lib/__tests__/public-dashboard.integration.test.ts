import PublicDashboard from '@/app/p/d/[token]/page';
import { renderToStaticMarkup } from 'react-dom/server';
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { NextRequest } from 'next/server';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { createTestDb } from '@/lib/auth/__tests__/pglite-db';
import * as s from '@/db/schema';
import { middleware } from '@/middleware';
import * as manage from '@/app/api/bi/dashboards/[id]/public/route';
import { GET } from '@/app/api/public/d/[token]/cards/[cardId]/route';
import { readDashboard } from '@/lib/public/dashboard';
import { readView } from '@/lib/public/read';

const state = vi.hoisted(() => ({ test: null as Awaited<ReturnType<typeof createTestDb>> | null }));
vi.mock('@/db', async () => ({ schema: await vi.importActual('@/db/schema'), get db() { return state.test!.db; } }));
const db = () => state.test!.db;
const id = randomUUID(), other = randomUUID(), local = randomUUID(), fixed = randomUUID(), foreign = randomUUID();
const tableId = randomUUID(), amount = randomUUID(), channel = randomUUID(), key = randomUUID();
const config = {
  tableOrView: 'bi_views."tbl_ventas_' + tableId.slice(0, 8) + '"',
  filters: [{ field: 'canal', operator: 'eq', value: "D'Angelo" }],
  metrics: [{ field: 'ventas', aggregation: 'sum', alias: 'Total' }],
};
const baseCard = { dashboardId: id, sourceType: 'local_baserow', chartType: 'kpi', code: 'K1',
  name: 'Facturación', queryConfigJson: config } as const;
const origin = 'https://app.test';
const keys: Record<string, string> = { api: key, lectura: randomUUID(), ajeno: randomUUID(), limitado: randomUUID() };
function request(method: 'GET' | 'POST' | 'DELETE', body?: unknown, role = 'editor', dashboardId = id) {
  return manage[method](new NextRequest(origin + '/api/bi/dashboards/' + dashboardId + '/public', {
    method, body: JSON.stringify(body),
    headers: role in keys ? { authorization: 'Bearer ' + keys[role] } : { cookie: 'fluxtable_session=' + role },
  }), { params: Promise.resolve({ id: dashboardId }) });
}
function get(token: string, cardId: string = local, search = '') {
  return GET(new NextRequest(origin + '/api/public/d/' + token + '/cards/' + cardId + search),
    { params: Promise.resolve({ token, cardId }) });
}
async function publish(role = 'editor', ids: string[] = [local]) {
  const { cards } = await (await request('GET', undefined, role)).json();
  const selected = cards.filter((c: { id: string }) => ids.includes(c.id))
    .map(({ id, revision }: { id: string; revision: string }) => ({ id, revision }));
  expect(selected).toHaveLength(ids.length);
  const result = await request('POST', { cards: selected, expiresInDays: 7 }, role);
  expect(result.status).toBe(201);
  const { link, url } = await result.json();
  expect(url).toMatch(/^\/p\/d\/[\w-]{43}$/);
  return { linkId: link.id, token: url.slice(5) };
}

beforeAll(async () => {
  state.test = await createTestDb();
  const migration = readFileSync('db/migrations/0002_bi_analytics_engine.sql', 'utf8');
  await state.test.client.exec(migration.split('-- 3. Tablas')[0]);
  const [ws, outside] = await db().insert(s.workspaces).values([
    { slug: 'uno', name: 'Uno' }, { slug: 'dos', name: 'Dos' },
  ]).returning();
  const [base, external] = await db().insert(s.bases).values([
    { workspaceId: ws.id, name: 'Base' }, { workspaceId: outside.id, name: 'Ajena' },
  ]).returning();
  const [, another] = await db().insert(s.tables).values([
    { baseId: base.id, name: 'Ventas', id: tableId }, { baseId: external.id, name: 'Ajena' },
  ]).returning();
  await db().insert(s.fields).values([
    { tableId, id: amount, name: 'Ventas', type: 'number' }, { tableId, id: channel, name: 'Canal', type: 'text' },
    { tableId, name: 'Clave', type: 'text', options: { sensitive: true } },
  ]);
  await db().insert(s.records).values([
    { tableId, data: { [amount]: 45, [channel]: "D'Angelo" } },
    { tableId, data: { [amount]: 500, [channel]: "D'Angelo" }, deletedAt: new Date() },
    { tableId, data: { [amount]: 250, [channel]: 'Privado' } },
  ]);
  await db().insert(s.biDashboards).values([
    { workspaceId: ws.id, id, name: 'Informe', code: 'D1' }, { workspaceId: ws.id, id: other, name: 'Otro', code: 'D2' },
  ]);
  await db().insert(s.biCards).values([
    { ...baseCard, id: local, description: 'Reservado' },
    { ...baseCard, id: foreign, dashboardId: other },
    { ...baseCard, id: fixed, name: 'Serie', chartType: 'bar', queryConfigJson: {}, order: 2,
      visualConfigJson: { staticData: { columns: ['día', 'total'], data: Array.from({ length: 510 }, (_, i) =>
        ({ día: i, total: 5, privado: 'oculto' })) } } },
    ...(['odoo_ro', 'voz_ro', 'pimcore_ro'] as const).map(sourceType => ({ ...baseCard, sourceType })),
    ...[
      { ...config, rawSql: 'SELECT 1' }, { tableOrView: 'public.users' },
      { tableOrView: 'bi_views.tbl_ajena_' + another.id.slice(0, 8) },
      { ...config, tableOrView: `(SELECT * FROM ${config.tableOrView}) AS s` },
      { ...config, dimensions: [{ field: 'clave' }] },
      { ...config, metrics: [{ aggregation: 'count', alias: 'mal"formado' }] },
      { ...config, filters: [{ field: 'canal', operator: 'in', value: [] }] },
    ].map(queryConfigJson => ({ ...baseCard, queryConfigJson })),
  ]);
  for (const role of ['owner', 'admin', 'editor', 'viewer', 'shared', 'externo', 'superadmin'] as const) {
    const [user] = await db().insert(s.users).values({ email: role + '@example.test',
      role: role === 'superadmin' || role === 'shared' ? role : 'member' }).returning();
    await db().insert(s.sessions).values({ userId: user.id, sessionToken: role, expiresAt: new Date(Date.now() + 600000) });
    if (role !== 'externo' && role !== 'shared' && role !== 'superadmin') {
      await db().insert(s.workspaceMembers).values({ workspaceId: ws.id, userId: user.id, role });
    }
    if (role === 'shared' || role === 'viewer') {
      await db().insert(s.dashboardShares).values({ dashboardId: id, email: user.email, role: 'propietario' });
    }
  }
  const token = (name: string, k: string, workspaceId: string, permissions: Record<string, unknown>) => ({
    name, workspaceId, prefix: k.slice(0, 8), permissions, tokenHash: createHash('sha256').update(k).digest('hex') });
  await db().insert(s.apiTokens).values([
    token('API', keys.api, ws.id, { mode: 'read_write', tables: 'all' }),
    token('Lectura', keys.lectura, ws.id, { mode: 'read', tables: 'all' }),
    token('Ajeno', keys.ajeno, outside.id, { mode: 'read_write', tables: 'all' }),
    token('Limitado', keys.limitado, ws.id, { mode: 'read_write', tables: [randomUUID()] }),
  ]);
}, 30000);
afterAll(async () => { await state.test?.client.close(); });

it.each([['viewer', 403], ['shared', 403], ['externo', 404], ['superadmin', 404], ['lectura', 403], ['ajeno', 404], ['limitado', 403], ['nadie', 401]] as const)(
  'impide a %s gestionar enlaces incluso con permisos de dashboard', async (role, status) => {
    for (const method of ['GET', 'POST', 'DELETE'] as const) {
      expect((await request(method, undefined, role)).status).toBe(status);
    }
  });

it('un token con escritura publica, rota y revoca; queda auditado sin el token', async () => {
  const { linkId, token } = await publish('api');
  const [stored] = await db().select().from(s.publicLinks).where(eq(s.publicLinks.id, linkId));
  expect(stored.createdBy).toBeNull();
  const list = await (await request('GET', undefined, 'api')).text();
  expect(list).not.toContain(token);
  expect((await request('POST', { linkId }, 'api')).status).toBe(200);
  expect((await request('DELETE', { linkId }, 'api')).status).toBe(204);
  const logs = await db().select().from(s.auditLogs).where(eq(s.auditLogs.recordId, linkId));
  expect(logs.map(l => l.action).sort()).toEqual(['create', 'delete', 'update']);
  expect(logs.every(l => l.actorType === 'api_token')).toBe(true);
  expect(JSON.stringify(logs)).not.toContain(token);
});

it.each(['editor', 'admin', 'owner'])('%s publica, rota y revoca solo en su dashboard', async role => {
  const { linkId, token } = await publish(role);
  const [stored] = await db().select().from(s.publicLinks).where(eq(s.publicLinks.id, linkId));
  expect(stored.kind).toBe('dashboard');
  expect(stored.tokenHash).toBe(createHash('sha256').update(token).digest('hex'));
  expect(stored.expiresAt!.getTime()).toBeGreaterThan(Date.now() + 6 * 86400000);
  const list = await (await request('GET', undefined, role)).text();
  expect(list).not.toContain(token);
  expect(list).not.toContain(stored.tokenHash);
  expect((await request('DELETE', { linkId }, role, other)).status).toBe(404);
  const { url } = await (await request('POST', { linkId }, role)).json();
  expect((await get(token)).status).toBe(404);
  expect((await readDashboard(token)).status).toBe(404);
  expect((await get(url.slice(5))).status).toBe(200);
  expect((await request('DELETE', { linkId }, role)).status).toBe(204);
  expect((await get(url.slice(5))).status).toBe(404);
  expect((await readDashboard(url.slice(5))).status).toBe(404);
  expect((await request('POST', { linkId }, role)).status).toBe(404);
});

it('excluye fuentes externas, SQL libre, filtros incompletos, campos sensibles y tablas ajenas', async () => {
  const { cards, excluded } = await (await request('GET')).json();
  expect(cards.map((c: { id: string }) => c.id)).toEqual([local, fixed]);
  expect(cards[0].table).toBe('Ventas');
  expect(excluded).toBe(10);
  const revision = cards[0].revision;
  expect((await request('POST', { cards: [{ id: foreign, revision }] })).status).toBe(409);
  for (const body of [{}, { cards: [] }, { cards: [{ id: local, revision }], rawSql: '' }]) {
    expect((await request('POST', body)).status).toBe(400);
  }
});

it('solo devuelve resultados de la consulta guardada y limita la proyección estática', async () => {
  const { token } = await publish('editor', [local, fixed]);
  expect(await readDashboard(token)).toEqual({ status: 200, data: { name: 'Informe',
    cards: [{ id: local, name: 'Facturación', chartType: 'kpi' }, { id: fixed, name: 'Serie', chartType: 'bar' }] } });
  const result = await get(token);
  expect(result.headers.get('cache-control')).toContain('no-store');
  expect(await result.json()).toEqual({ columns: ['Total'], rows: [['45']], truncated: false });
  const series = await (await get(token, fixed)).json();
  expect(series.rows).toHaveLength(500);
  expect(series.rows[0]).toEqual([0, 5]);
  expect(series.truncated).toBe(true);
  expect((await readView(token)).status).toBe(404);
});

it('rechaza entradas del navegador, tokens inválidos y tarjetas ajenas o sin seleccionar', async () => {
  const { token } = await publish();
  for (const key of ['filters', 'rawSql', 'queryConfig', 'limit', 'sourceType']) {
    expect((await get(token, local, '?' + key + '=otro')).status).toBe(400);
  }
  for (const card of [foreign, fixed, 'no-uuid']) expect((await get(token, card)).status).toBe(404);
  expect((await get('invalido')).status).toBe(404);
  expect((await get('x'.repeat(43))).status).toBe(404);
});

it('vuelve a validar la pertenencia, fuente y revisión en cada petición', async () => {
  const { token } = await publish();
  for (const change of [
    { dashboardId: other }, { sourceType: 'voz_ro' as const }, { queryConfigJson: { ...config, rawSql: 'SELECT 1' } },
    { queryConfigJson: { ...config, filters: [] } },
  ]) {
    try {
      await db().update(s.biCards).set(change).where(eq(s.biCards.id, local));
      expect((await get(token)).status).toBe(404);
      expect((await readDashboard(token)).status).toBe(404);
    } finally {
      await db().update(s.biCards).set(baseCard).where(eq(s.biCards.id, local));
    }
  }
});

it('comparte el límite y aplica la expiración a página y tarjetas', async () => {
  const { token, linkId } = await publish();
  await db().update(s.publicLinks).set({ windowHits: 119 }).where(eq(s.publicLinks.id, linkId));
  expect((await readDashboard(token)).status).toBe(200);
  expect((await get(token)).status).toBe(429);
  await db().update(s.publicLinks).set({ expiresAt: new Date(0) }).where(eq(s.publicLinks.id, linkId));
  expect((await get(token)).status).toBe(404);
  expect((await readDashboard(token)).status).toBe(404);
});

it('el middleware solo abre GET en las dos rutas exactas y evita rastreo y referencias', async () => {
  for (const path of ['/p/d/token', '/api/public/d/token/cards/id']) {
    const res = await middleware(new NextRequest(origin + path));
    expect(res.headers.get('x-middleware-next')).toBe('1');
    expect(res.headers.get('referrer-policy')).toBe('no-referrer');
    expect(res.headers.get('x-robots-tag')).toBe('noindex, nofollow');
    expect(res.headers.get('cache-control')).toContain('no-store');
    for (const method of ['POST', 'PATCH', 'PUT', 'DELETE', 'HEAD']) {
      expect((await middleware(new NextRequest(origin + path, { method }))).status).toBe(401);
    }
    expect((await middleware(new NextRequest(origin + path + '/extra'))).status).toBe(404);
  }
});

it('renderiza solo los títulos, sin SQL, filtros, descripciones ni controles privados', async () => {
  const { token, linkId } = await publish();
  const page = () => PublicDashboard({ params: Promise.resolve({ token }), searchParams: Promise.resolve({}) });
  const html = renderToStaticMarkup(await page());
  expect(html).toContain('Solo lectura');
  expect(html).toContain('Facturación');
  expect(html).not.toMatch(/bi_views|Total|queryConfig|Angelo|Reservado|Serie|Editar|Compartir/);
  await request('DELETE', { linkId });
  await expect(page()).rejects.toThrow(/404/);
});

it('limita también las consultas agrupadas y retira tarjetas al marcar un campo sensible', async () => {
  const [card] = await db().insert(s.biCards).values({
    ...baseCard, chartType: 'table', queryConfigJson: {
      tableOrView: config.tableOrView, dimensions: [{ field: 'canal' }],
      metrics: [{ aggregation: 'count', field: '*', alias: 'Pedidos' }], limit: 10000,
    },
  }).returning();
  const { token } = await publish('editor', [card.id]);
  try {
    await db().insert(s.records).values(Array.from({ length: 501 }, (_, i) =>
      ({ tableId, data: { [channel]: 'Grupo ' + i } })));
    const result = await (await get(token, card.id)).json();
    expect(result.truncated).toBe(true);
    expect(result.rows).toHaveLength(500);
    expect(result.columns).toEqual(['canal', 'Pedidos']);
    await db().update(s.fields).set({ options: { sensitive: true } }).where(eq(s.fields.id, channel));
    expect((await get(token, card.id)).status).toBe(404);
  } finally {
    await db().update(s.fields).set({ options: {} }).where(eq(s.fields.id, channel));
    await db().delete(s.biCards).where(eq(s.biCards.id, card.id));
  }
});
