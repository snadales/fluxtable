import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { NextRequest } from 'next/server';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { createTestDb } from '@/lib/auth/__tests__/pglite-db';
import * as s from '@/db/schema';
import { POST } from '@/app/api/bi/query/route';
import { cardData, dashboardCards } from '@/lib/public/dashboard-cards';
import { BiViewsGenerator } from '@/lib/bi/generators/views-generator';
import { labelValue, optionLabels } from '@/lib/bi/option-labels';

const state = vi.hoisted(() => ({ test: null as Awaited<ReturnType<typeof createTestDb>> | null }));
vi.mock('@/db', async () => ({ schema: await vi.importActual('@/db/schema'), get db() { return state.test!.db; } }));
vi.mock('@/lib/auth/auth-guard', () => ({
  requireAuth: async () => ({ authenticated: true, user: { id: 'u', role: 'superadmin', email: 'u@example.test' } }),
}));
const db = () => state.test!.db;
const tableId = randomUUID(), status = randomUUID(), dashboardId = randomUUID(), workspaceId = randomUUID();
const view = BiViewsGenerator.viewName(tableId, 'Tareas');
const config = {
  tableOrView: 'bi_views."' + view + '"',
  dimensions: [{ field: 'estado', alias: 'Estado' }],
  metrics: [{ aggregation: 'count', alias: 'Total' }],
  sort: [{ field: 'Estado', direction: 'asc' }],
};

beforeAll(async () => {
  state.test = await createTestDb();
  await state.test.client.exec(readFileSync('db/migrations/0002_bi_analytics_engine.sql', 'utf8').split('-- 3. Tablas')[0]);
  await db().insert(s.workspaces).values({ id: workspaceId, slug: 'qa', name: 'QA' });
  const [base] = await db().insert(s.bases).values({ workspaceId, name: 'Base' }).returning();
  await db().insert(s.tables).values({ id: tableId, baseId: base.id, name: 'Tareas' });
  const fields = [{ id: status, name: 'Estado', type: 'select' as const, options: { options: [
    { id: 'op-1', value: 'Pendiente' }, { id: 'op-2', value: 'Hecho' },
  ] } }];
  await db().insert(s.fields).values({ tableId, ...fields[0] });
  await db().insert(s.records).values(['op-1', 'op-1', 'op-2'].map(v => ({ tableId, data: { [status]: v } })));
  await db().execute(sql.raw(BiViewsGenerator.generateViewSql(tableId, 'Tareas', fields).createSql));
  await db().insert(s.biDashboards).values({ id: dashboardId, workspaceId, name: 'Informe', code: 'D1' });
  await db().insert(s.biCards).values({ dashboardId, sourceType: 'local_baserow', chartType: 'bar', code: 'K1',
    name: 'Por estado', queryConfigJson: config });
});
afterAll(async () => { await state.test?.client.close(); });

it('la consulta interna conserva los identificadores y entrega sus etiquetas', async () => {
  const response = await POST(new NextRequest('https://app.test/api/bi/query', {
    method: 'POST', body: JSON.stringify({ queryConfig: config, useCache: false }),
  }));
  const json = await response.json();
  expect(response.status).toBe(200);
  expect(json.data.map((row: { Estado: string }) => row.Estado)).toEqual(['op-1', 'op-2']);
  expect(json.labels).toEqual({ Estado: { 'op-1': 'Pendiente', 'op-2': 'Hecho' } });
});

it('el enlace público entrega etiquetas, nunca identificadores', async () => {
  const { allowed } = await dashboardCards({ id: dashboardId, workspaceId });
  const data = await cardData(allowed[0]);
  expect(data.rows.map(row => row[0])).toEqual(['Pendiente', 'Hecho']);
});

it('traduce listas y columnas sin agregar, y respeta lo desconocido', () => {
  const fields = [{ name: 'Marcas', type: 'multiselect', options: { options: [{ id: 'a', value: 'Alta' }] } }];
  const labels = optionLabels(fields, {}, BiViewsGenerator.sanitizeIdentifier).marcas;
  expect(labelValue(labels, '["a","x"]')).toBe('Alta, x');
  expect(labelValue(labels, ['a'])).toBe('Alta');
  expect(labelValue(labels, '[borrador]')).toBe('[borrador]');
  expect(labelValue(labels, 'constructor')).toBe('constructor');
  expect(labelValue(labels, 3)).toBe(3);
  expect(optionLabels(fields, { metrics: [{}] }, BiViewsGenerator.sanitizeIdentifier)).toEqual({});
});
