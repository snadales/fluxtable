/** #82: la ruta real de consulta contra una vista de reportes generada, en PGlite. */
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import { NextRequest } from 'next/server';
import { sql } from 'drizzle-orm';

const state = vi.hoisted(() => ({ testDb: null as any }));

vi.mock('@/db', async () => {
  const { createTestDb } = await import('@/lib/auth/__tests__/pglite-db');
  const schema = await import('@/db/schema');
  state.testDb = await createTestDb();
  return { db: state.testDb.db, schema };
});
vi.mock('@/lib/auth/auth-guard', () => ({
  requireAuth: async () => ({
    authenticated: true,
    user: { id: 'u', email: 'admin@ejemplo.cl', role: 'superadmin', isApiToken: false },
  }),
}));

import * as schema from '@/db/schema';
import { db } from '@/db';
import { POST } from '@/app/api/bi/query/route';
import { BiViewsGenerator } from '@/lib/bi/generators/views-generator';
import { useDashboardStore } from '@/lib/bi/state/dashboard-store';

let view: string;

beforeAll(async () => {
  const [workspace] = await db.insert(schema.workspaces).values({ name: 'W', slug: 'w' }).returning();
  const [base] = await db.insert(schema.bases).values({ workspaceId: workspace.id, name: 'B' }).returning();
  const [table] = await db.insert(schema.tables).values({ baseId: base.id, name: 'Ventas' }).returning();
  const [field] = await db.insert(schema.fields)
    .values({ tableId: table.id, name: 'estado', type: 'text' }).returning();
  await db.insert(schema.records).values([
    { tableId: table.id, data: { [field.id]: 'a' }, createdAt: new Date('2020-01-01T12:00:00Z') },
    { tableId: table.id, data: { [field.id]: 'b' }, createdAt: new Date() },
  ]);
  const generated = BiViewsGenerator.generateViewSql(table.id, table.name, [field]);
  await db.execute(sql.raw('CREATE SCHEMA IF NOT EXISTS bi_views'));
  await db.execute(sql.raw(generated.createSql));
  view = `bi_views.${generated.viewName}`;
}, 60_000);

afterAll(() => state.testDb.client.close());

async function run(queryConfig: Record<string, unknown>) {
  const res = await POST(new NextRequest('http://test/api/bi/query', {
    method: 'POST',
    body: JSON.stringify({ sourceType: 'local_baserow', useCache: false, queryConfig: { tableOrView: view, ...queryConfig } }),
  }));
  return { status: res.status, body: await res.json() };
}
const count = [{ field: '*', aggregation: 'count', alias: 'n' }];

describe('POST /api/bi/query sobre una vista generada', () => {
  it('el filtro inicial del dashboard es «todo el historial» y no oculta filas antiguas', async () => {
    const range = useDashboardStore.getState().activeTimeRange;
    expect(range).toEqual({ field: 'row_created_at', preset: 'all' });
    const { status, body } = await run({ metrics: count, dateRange: range });
    expect(status).toBe(200);
    expect(Number(body.data[0].n)).toBe(2);
  });

  it('traduce created_at guardado en rango, filtros, orden y dimensiones', async () => {
    const ranged = await run({ metrics: count, dateRange: { field: 'created_at', preset: 'last_7_days' } });
    expect(ranged.status).toBe(200);
    expect(Number(ranged.body.data[0].n)).toBe(1);

    const grouped = await run({
      metrics: count,
      dimensions: [{ field: 'created_at' }],
      filters: [{ field: 'updated_at', operator: 'gte', value: '2000-01-01' }],
      sort: [{ field: 'created_at', direction: 'asc' }],
    });
    expect(grouped.status).toBe(200);
    expect(Object.keys(grouped.body.data[0])).toContain('created_at');
  });

  it('responde 400 UNKNOWN_FIELD con el nombre del campo', async () => {
    const { status, body } = await run({ metrics: [{ field: 'no_existe', aggregation: 'sum' }] });
    expect(status).toBe(400);
    expect(body).toMatchObject({ error: 'UNKNOWN_FIELD', field: 'no_existe' });
  });

  it('otro fallo responde 500 genérico, sin SQL ni mensaje de la base', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { status, body } = await run({ tableOrView: 'bi_views.no_hay_00000000', metrics: count });
    expect(status).toBe(500);
    expect(body.requestId).toBeTruthy();
    expect(JSON.stringify(body)).not.toMatch(/SELECT|relation|no_hay/i);
    expect(log).toHaveBeenCalled();
    log.mockRestore();
  });
});
