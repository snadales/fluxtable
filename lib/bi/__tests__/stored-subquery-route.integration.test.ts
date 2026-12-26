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
vi.mock('@/lib/auth/auth-guard', () => {
  const requireAuth = async () => ({ authenticated: true, user: state.user });
  return { requireAuth, requireSuperadmin: requireAuth };
});

import * as schema from '@/db/schema';
import { db } from '@/db';
import { POST as query } from '@/app/api/bi/query/route';
import { POST as createCard } from '@/app/api/bi/cards/route';
import { PATCH as patchCard } from '@/app/api/bi/cards/[id]/route';
import { POST as evaluateAlerts } from '@/app/api/bi/alerts/evaluate/route';
import { MAX_ROWS } from '@/lib/bi/analytics/stored-subquery-runner';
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

describe('la forma de la consulta se exige al guardar', () => {
  const create = (queryConfigJson: unknown, extra: object = {}) => createCard(json('POST', {
    dashboardId: dashboard, name: 'F', chartType: 'table', sourceType: 'local_baserow', queryConfigJson, ...extra }));
  const shapes = (): [string, unknown][] => [
    ['texto JSON', JSON.stringify(config)], ['texto JSON de tabla simple', JSON.stringify({ ...config, tableOrView: own })],
    ['texto JSON hacia otro workspace', JSON.stringify({ ...config, tableOrView: foreign })],
    ['doble texto', JSON.stringify(JSON.stringify(config))], ['texto', 'x'], ['texto vacío', ''], ['lista', [config]], ['número', 1], ['booleano', false],
    ['origen lista', { ...config, tableOrView: [own] }], ['origen objeto', { ...config, tableOrView: { a: own } }], ['origen número', { ...config, tableOrView: 0 }],
    ['columna con comillas', { ...config, tableOrView: own, dimensions: [{ field: 'a" b' }] }], ['métricas en texto', { ...config, tableOrView: own, metrics: 'x' }],
  ];

  it.each(['superadmin', 'editor', 'token'])('%s: POST y PATCH responden 400 y no guardan nada', async (who) => {
    const id = await newCard({ ...config, tableOrView: own });
    as(who);
    const before = await db.$count(schema.biCards);
    for (const [name, value] of shapes()) {
      expect((await create(value)).status, `POST ${name}`).toBe(400);
      expect((await patch(id, { queryConfigJson: value })).status, `PATCH ${name}`).toBe(400);
    }
    expect((await patch(id, { queryConfigJson: null })).status).toBe(400);
    expect((await patch(id, { sourceType: 'otra' })).status).toBe(400);
    expect((await create({ ...config, tableOrView: own }, { sourceType: ['local_baserow'] })).status).toBe(400);
    expect(await db.$count(schema.biCards)).toBe(before);
    const [row] = await db.select().from(schema.biCards).where(eq(schema.biCards.id, id));
    expect(row.queryConfigJson).toEqual({ ...config, tableOrView: own });
  });

  it.each(['editor', 'token'])('%s guarda una consulta de su workspace, o ninguna', async (who) => {
    as(who);
    for (const value of [{ ...config, tableOrView: own }, {}, undefined]) {
      const res = await create(value);
      expect(res.status).toBeLessThan(300);
      const { card: created } = await res.json();
      expect((await patch(created.id, { queryConfigJson: { ...config, tableOrView: own, limit: 5 } })).status).toBe(200);
    }
  });

  it.each(['superadmin', 'editor', 'token'])('%s no guarda datos de fuera del workspace del dashboard', async (who) => {
    const id = await newCard({ ...config, tableOrView: own });
    as(who);
    const sources = [foreign, 'public.users', 'users', 'pg_catalog.pg_roles', 'ventas', `(SELECT f.canal, f.monto FROM ${foreign} f) AS s`];
    for (const tableOrView of sources) {
      expect([403, 404], tableOrView).toContain((await create({ ...config, tableOrView })).status);
      expect([403, 404], tableOrView).toContain((await patch(id, { queryConfigJson: { ...config, tableOrView } })).status);
    }
  });

  it('ni un superadmin guarda una subconsulta fuera de lo permitido', async () => {
    as('superadmin');
    const endless = `(WITH RECURSIVE t AS (SELECT 1 AS n UNION ALL SELECT n + 1 FROM t) SELECT t.n AS canal, 1 AS monto FROM t, ${own} v) AS s`;
    for (const tableOrView of [endless, '(SELECT u.email AS canal, 1 AS monto FROM public.users u) AS s']) {
      expect((await create({ ...config, tableOrView })).status).toBe(400);
    }
  });
});

describe('lo ya guardado se comprueba otra vez al ejecutar', () => {
  const everyone = ['editor', 'viewer', 'lector', 'token', 'tokenLectura'];

  it.each(everyone)('%s: una configuración guardada como texto no se ejecuta', async (who) => {
    for (const tableOrView of [source, own, foreign]) {
      const id = await newCard({});
      await db.execute(sql`UPDATE bi_cards SET query_config_json = to_jsonb(${JSON.stringify({ ...config, tableOrView })}::text) WHERE id = ${id}`);
      as(who);
      for (const queryConfig of [undefined, {}, { ...config, tableOrView }]) {
        const { status, body } = await run({ cardId: id, queryConfig });
        expect(status).toBe(400);
        expect(body.data).toBeUndefined();
      }
    }
  });

  it.each(everyone)('%s: una tarjeta de tabla simple hacia otro workspace no devuelve datos', async (who) => {
    const stored = { ...config, tableOrView: foreign };
    const id = await newCard(stored);
    as(who);
    const { status, body } = await run({ cardId: id, queryConfig: stored });
    expect([403, 404]).toContain(status);
    expect(body.data).toBeUndefined();
    expect(JSON.stringify(body)).not.toContain('999');
  });

  it.each(['viewer', 'lector'])('%s: la tabla simple del workspace carga', async (who) => {
    const id = await newCard({ ...config, tableOrView: own });
    as(who);
    const { status, body } = await run({ cardId: id });
    expect(status).toBe(200);
    expect(totals(body)).toEqual([['ml', 150], ['web', 30]]);
  });

  it('las alertas no evalúan una tarjeta hacia otro workspace', async () => {
    const rows = await Promise.all([own, foreign].map(async (tableOrView) => {
      const id = await newCard({ tableOrView, metrics: [{ field: 'monto', aggregation: 'sum', alias: 'v' }] });
      await db.insert(schema.biThresholds).values({ cardId: id, metricKey: 'v', warningValue: '1', criticalValue: '2' });
      const [alert] = await db.insert(schema.biAlerts).values({ cardId: id, webhookUrl: 'http://127.0.0.1:9/no' }).returning();
      return alert;
    }));
    const calls = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}'));
    as('superadmin');
    const res = await evaluateAlerts(json('POST', {}));
    expect(res.status).toBe(200);
    const text = JSON.stringify(await res.json()) + JSON.stringify(calls.mock.calls);
    calls.mockRestore();
    expect(text).toContain(rows[0].id);
    expect(text).not.toContain('999');
  });
});

describe('subconsultas permitidas', () => {
  it.each(['superadmin', 'editor', 'viewer', 'lector'])('%s: replace() y literales con palabras reservadas', async (who) => {
    const stored = { ...config, tableOrView: `(SELECT replace(v.canal, 'm', 'x') AS canal, v.monto, 'update' AS estado FROM ${own} v WHERE v.canal <> 'drop create') AS s` };
    const id = await newCard(stored);
    as(who);
    const { status, body } = await run({ cardId: id, queryConfig: stored });
    expect(status, JSON.stringify(body)).toBe(200);
    expect(totals(body)).toEqual([['web', 30], ['xl', 150]]);
  });
  it('el bloqueo de palabras reservadas sigue para SQL libre', async () => {
    as('superadmin');
    expect((await run({ rawSql: 'DELETE FROM users' })).status).toBe(403);
  });
  it('recorta y avisa sobre el tope de filas', async () => {
    const digits = (alias: string) => `(VALUES ${Array.from({ length: 25 }, (_, i) => `(${i})`).join(', ')}) AS ${alias}(n)`;
    const tableOrView = `(SELECT v.canal, a.n * 625 + b.n * 25 + c.n AS monto FROM ${own} v
      CROSS JOIN ${digits('a')} CROSS JOIN ${digits('b')} CROSS JOIN ${digits('c')} WHERE v.canal = 'web') AS s`;
    const rows = async (extra: object) => {
      const stored = { tableOrView, metrics: [], dimensions: [{ field: 'monto' }], ...extra };
      const id = await newCard(stored);
      as('viewer');
      return (await run({ cardId: id, queryConfig: stored })).body;
    };
    for (const extra of [{}, { limit: 100_000_000 }]) {
      const body = await rows(extra);
      expect(body.data, JSON.stringify(body).slice(0, 200)).toHaveLength(MAX_ROWS);
      expect(body.meta.truncated).toBe(true);
    }
    const small = await rows({ limit: 7 });
    expect(small.data).toHaveLength(7);
    expect(small.meta.truncated).toBeUndefined();
  });
});
