/** #191: tarjetas cuyo origen guardado es una subconsulta, con las rutas reales sobre PGlite. */
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import { NextRequest } from 'next/server';
import { eq, sql } from 'drizzle-orm';

const state = vi.hoisted(() => ({ user: null as any, testDb: null as any }));
vi.mock('@/db', async () => {
  const { createTestDb } = await import('@/lib/auth/__tests__/pglite-db');
  const schema = await import('@/db/schema');
  state.testDb = await createTestDb();
  return { db: state.testDb.db, schema };
});
vi.mock('@/lib/auth/auth-guard', () => ({ requireAuth: async () => ({ authenticated: true, user: state.user }) }));

import * as schema from '@/db/schema';
import { db } from '@/db';
import { POST as query } from '@/app/api/bi/query/route';
import { POST as createCard } from '@/app/api/bi/cards/route';
import { PATCH as patchCard } from '@/app/api/bi/cards/[id]/route';
import { BiViewsGenerator } from '@/lib/bi/generators/views-generator';

const people: Record<string, any> = {};
const as = (who: string) => { state.user = people[who]; };
let dashboard: string;
let own: string;
let foreign: string;
let source: string;
let config: Record<string, any>;
let card: string;
let n = 0;

async function seedTable(workspaceId: string, name: string, rows: [string, number, string][]) {
  const [base] = await db.insert(schema.bases).values({ workspaceId, name }).returning();
  const [table] = await db.insert(schema.tables).values({ baseId: base.id, name }).returning();
  const fields = await db.insert(schema.fields).values([
    { tableId: table.id, name: 'canal', type: 'text' as const, order: 0 },
    { tableId: table.id, name: 'monto', type: 'number' as const, order: 1 },
    { tableId: table.id, name: 'fecha', type: 'text' as const, order: 2 },
  ]).returning();
  await db.insert(schema.records).values(rows.map((row) => ({
    tableId: table.id, data: Object.fromEntries(fields.map((field, i) => [field.id, row[i]])),
  })));
  const view = BiViewsGenerator.generateViewSql(table.id, name, fields);
  await db.execute(sql.raw('CREATE SCHEMA IF NOT EXISTS bi_views'));
  await db.execute(sql.raw(view.createSql));
  return `bi_views.${view.viewName}`;
}

async function newCard(queryConfigJson: unknown, sourceType: any = 'local_baserow') {
  const [row] = await db.insert(schema.biCards).values({
    code: `T${++n}`, dashboardId: dashboard, name: 'T', chartType: 'table', sourceType, queryConfigJson: queryConfigJson as any,
  }).returning();
  return row.id;
}
async function run(body: Record<string, unknown>) {
  const res = await query(new NextRequest('http://test/api/bi/query', {
    method: 'POST', body: JSON.stringify({ sourceType: 'local_baserow', useCache: false, ...body }),
  }));
  return { status: res.status, body: await res.json() };
}
const json = (method: string, body: unknown) => new NextRequest('http://test/api/bi/cards', { method, body: JSON.stringify(body) });
const patch = (id: string, body: unknown) => patchCard(json('PATCH', body), { params: Promise.resolve({ id }) });

beforeAll(async () => {
  const helpers = fs.readFileSync('db/migrations/0002_bi_analytics_engine.sql', 'utf8')
    .match(/CREATE OR REPLACE FUNCTION public\.safe_[\s\S]*?LANGUAGE[^;]*;/g)!;
  expect(helpers).toHaveLength(2);
  for (const helper of helpers) await state.testDb.client.exec(helper);
  const [a] = await db.insert(schema.workspaces).values({ name: 'A', slug: 'a' }).returning();
  const [b] = await db.insert(schema.workspaces).values({ name: 'B', slug: 'b' }).returning();
  for (const [who, role, member] of [['superadmin', 'superadmin', null], ['editor', 'member', 'editor'],
    ['viewer', 'member', 'viewer'], ['lector', 'shared', null], ['ajeno', 'member', null]] as const) {
    const [u] = await db.insert(schema.users).values({ email: `${who}@ejemplo.cl`, name: who, role }).returning();
    people[who] = { id: u.id, email: u.email, role, isApiToken: false };
    if (member) await db.insert(schema.workspaceMembers).values({ workspaceId: a.id, userId: u.id, role: member });
  }
  const token = (permissions: unknown, workspaceId = a.id) => ({
    id: '00000000-0000-4000-8000-000000000001', email: 'token:t', role: 'api_token', isApiToken: true, workspaceId, permissions });
  people.token = token({ mode: 'read_write', tables: 'all' });
  people.tokenLectura = token({ mode: 'read', tables: 'all' });
  people.tokenRestringido = token({ mode: 'read_write', tables: [] });
  people.tokenAjeno = token({ mode: 'read_write', tables: 'all' }, b.id);

  own = await seedTable(a.id, 'Ventas', [['ml', 100, '2026-01-10'], ['ml', 50, '2026-02-10'], ['web', 30, '2026-02-15']]);
  foreign = await seedTable(b.id, 'Secreta', [['x', 999, '2026-01-01']]);
  const [d] = await db.insert(schema.biDashboards).values({ code: 'D1', workspaceId: a.id, name: 'D' }).returning();
  dashboard = d.id;
  await db.insert(schema.dashboardShares).values({ dashboardId: d.id, email: 'lector@ejemplo.cl', role: 'lector' });

  // Forma real anonimizada: UNION ALL, ventana, LATERAL VALUES, EXISTS y `created_at` propio.
  source = `(SELECT t.fecha::date AS created_at, t.canal, t.monto, t.n, g.g_d AS grupo
    FROM (SELECT v.*, row_number() OVER (PARTITION BY v.canal ORDER BY v.fecha DESC) AS n FROM ${own} v
      WHERE EXISTS (SELECT 1 FROM ${own} z WHERE z.canal IS NOT DISTINCT FROM v.canal)
      UNION ALL SELECT w.*, 0 AS n FROM ${own} w WHERE w.canal IN ('nada')) t
    CROSS JOIN LATERAL (VALUES ('total'), (coalesce(t.canal, ''))) AS g(g_d)
    WHERE g.g_d = 'total') AS cierres`;
  config = {
    tableOrView: source,
    metrics: [{ field: 'monto', aggregation: 'sum', alias: 'Venta ($ CLP)' }],
    dimensions: [{ field: 'canal' }],
    sort: [{ field: 'canal', direction: 'asc' }],
  };
  card = await newCard(config);
}, 60_000);
afterAll(() => state.testDb.client.close());

const totals = (body: any) => body.data.map((row: any) => [row.canal, Number(row['Venta ($ CLP)'])]);

describe('la tarjeta guardada vuelve a cargar', () => {
  it.each(['superadmin', 'editor', 'viewer', 'lector', 'token', 'tokenLectura'])('%s', async (who) => {
    as(who);
    const { status, body } = await run({ cardId: card, queryConfig: config });
    expect(status, JSON.stringify(body)).toBe(200);
    expect(totals(body)).toEqual([['ml', 150], ['web', 30]]);
  });

  it.each(['superadmin', 'editor', 'viewer'])('%s: rango global y filtro cruzado', async (who) => {
    as(who);
    const range = { field: 'row_created_at', preset: 'custom', startDate: '2026-02-01', endDate: '2026-02-28' };
    const ranged = await run({ cardId: card, queryConfig: { ...config, dateRange: range } });
    expect(ranged.status, JSON.stringify(ranged.body)).toBe(200);
    expect(totals(ranged.body)).toEqual([['ml', 50], ['web', 30]]);
    const crossed = await run({ cardId: card, queryConfig: { ...config, filters: [{ field: 'canal', operator: 'eq', value: 'web' }] } });
    expect(totals(crossed.body)).toEqual([['web', 30]]);
  });
});

describe('el SQL nunca viene del cliente', () => {
  const evil = () => ({ ...config, tableOrView: `(SELECT v.canal, 777 AS monto FROM ${own} v) AS s` });

  it.each(['superadmin', 'editor', 'viewer', 'token'])('%s: con tarjeta se ejecuta lo guardado', async (who) => {
    as(who);
    const { status, body } = await run({ cardId: card, queryConfig: evil() });
    expect(status).toBe(200);
    expect(totals(body)).toEqual([['ml', 150], ['web', 30]]);
  });
  it.each(['superadmin', 'editor', 'token'])('%s: sin tarjeta, 400 aunque sea idéntico al guardado', async (who) => {
    as(who);
    expect((await run({ queryConfig: config })).status).toBe(400);
  });
  it.each(['superadmin', 'editor'])('%s: con una tarjeta de tabla simple, 400', async (who) => {
    const simple = await newCard({ ...config, tableOrView: own });
    as(who);
    expect((await run({ cardId: simple, queryConfig: evil() })).status).toBe(400);
  });
});

describe('permisos y alcance', () => {
  it.each(['ajeno', 'tokenAjeno'])('%s no ve la tarjeta', async (who) => {
    as(who);
    expect((await run({ cardId: card, queryConfig: config })).status).toBe(404);
  });
  it('un token sin acceso a la tabla recibe un rechazo', async () => {
    as('tokenRestringido');
    const { status, body } = await run({ cardId: card, queryConfig: config });
    expect([403, 404]).toContain(status);
    expect(body.data).toBeUndefined();
  });
  it.each(['superadmin', 'editor', 'viewer', 'lector'])('%s: una subconsulta hacia otro workspace no se ejecuta', async (who) => {
    const stored = { ...config, tableOrView: `(SELECT v.canal, v.monto FROM ${own} v UNION ALL SELECT f.canal, f.monto FROM ${foreign} f) AS s` };
    const id = await newCard(stored);
    as(who);
    const { status, body } = await run({ cardId: id, queryConfig: stored });
    expect(status).toBe(403);
    expect(JSON.stringify(body)).not.toContain('999');
  });
  it('un esquema real como calificador se rechaza', async () => {
    await db.execute(sql.raw('CREATE SCHEMA IF NOT EXISTS otro'));
    const stored = { ...config, tableOrView: `(SELECT v.canal, v.monto FROM ${own} v, otro.cosa) AS s` };
    const id = await newCard(stored);
    as('viewer');
    expect((await run({ cardId: id, queryConfig: stored })).status).toBe(403);
  });
  it('una tabla interna sin calificar no se resuelve', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const stored = { ...config, tableOrView: `(SELECT u.email AS canal, 1 AS monto FROM users u, ${own} v) AS s` };
    const id = await newCard(stored);
    as('viewer');
    const { status, body } = await run({ cardId: id, queryConfig: stored });
    expect(status).toBe(500);
    expect(JSON.stringify(body)).not.toContain('@ejemplo.cl');
    log.mockRestore();
  });
  it('una fuente externa con subconsulta sigue en 400', async () => {
    const id = await newCard(config, 'voz_ro');
    as('viewer');
    expect((await run({ cardId: id, queryConfig: config })).status).toBe(400);
  });
});

describe('guardar SQL en una tarjeta', () => {
  const body = () => ({ dashboardId: dashboard, name: 'N', chartType: 'table', sourceType: 'local_baserow', queryConfigJson: config });

  it.each(['editor', 'token'])('%s no puede crearla ni cambiar el SQL', async (who) => {
    as(who);
    expect((await createCard(json('POST', body()))).status).toBe(403);
    const changed = { ...config, tableOrView: `(SELECT v.canal, v.monto FROM ${own} v) AS s` };
    expect((await patch(card, { queryConfigJson: changed })).status).toBe(403);
    expect((await patch(card, { sourceType: 'voz_ro' })).status).toBe(403);
    const [row] = await db.select().from(schema.biCards).where(eq(schema.biCards.id, card));
    expect(row.queryConfigJson).toEqual(config);
  });
  it('editor puede editar lo demás conservando el SQL', async () => {
    const id = await newCard(config);
    as('editor');
    expect((await patch(id, { name: 'Otro', queryConfigJson: { ...config, limit: 5 } })).status).toBe(200);
  });
  it('superadmin puede crearla', async () => {
    as('superadmin');
    expect((await createCard(json('POST', body()))).status).toBeLessThan(300);
  });
});
