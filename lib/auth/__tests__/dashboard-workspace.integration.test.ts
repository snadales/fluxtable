/**
 * Matriz de acceso a dashboards por workspace (snadales/fluxtable#120): rutas reales sobre Postgres
 * en memoria (PGlite), autenticación simulada.
 */
import { describe, it, expect, vi, beforeAll } from 'vitest';
import { NextRequest } from 'next/server';

const state = vi.hoisted(() => ({ user: null as any, testDb: null as any }));

vi.mock('@/db', async () => {
  const { createTestDb } = await import('./pglite-db');
  const schema = await import('@/db/schema');
  state.testDb = await createTestDb();
  return { db: state.testDb.db, schema };
});

vi.mock('@/lib/auth/auth-guard', () => ({
  requireAuth: async () => ({ authenticated: true, user: state.user }),
}));

import * as schema from '@/db/schema';
import { db } from '@/db';
import * as dashboardsRoute from '@/app/api/bi/dashboards/route';
import * as dashboardRoute from '@/app/api/bi/dashboards/[id]/route';
import * as sharesRoute from '@/app/api/bi/dashboards/[id]/shares/route';
import * as publicRoute from '@/app/api/bi/dashboards/[id]/public/route';
import * as cardsRoute from '@/app/api/bi/cards/route';
import * as cardRoute from '@/app/api/bi/cards/[id]/route';
import * as queryRoute from '@/app/api/bi/query/route';
import * as foldersRoute from '@/app/api/bi/folders/route';

const PEOPLE = {
  superadmin: { role: 'superadmin', ws: null },
  owner: { role: 'member', ws: 'owner' },
  admin: { role: 'member', ws: 'admin' },
  editor: { role: 'member', ws: 'editor' },
  viewer: { role: 'member', ws: 'viewer' },
  sinPertenencia: { role: 'member', ws: null },
  lector: { role: 'shared', ws: null },
  propietario: { role: 'shared', ws: null },
  pending: { role: 'pending', ws: null },
} as const;
const TOKENS = {
  tokenLectura: { mode: 'read', tables: 'all' },
  tokenEscritura: { mode: 'read_write', tables: 'all' },
  tokenRestringido: { mode: 'read_write', tables: [] },
  tokenBorrado: { mode: 'read_write', tables: 'all', delete: true },
  tokenAjeno: { mode: 'read_write', tables: 'all', delete: true },
};
type Who = keyof typeof PEOPLE | keyof typeof TOKENS;

const ids: Record<string, string> = {};
let ws: string;
let other: string;
let foreignFolder: string;
let foreignView: string;

function as(who: Who) {
  if (who in TOKENS) {
    state.user = {
      id: '00000000-0000-4000-8000-000000000001', email: `token:${who}`, role: 'api_token', name: who, isApiToken: true,
      workspaceId: who === 'tokenAjeno' ? other : ws, permissions: TOKENS[who as keyof typeof TOKENS],
    };
  } else {
    const person = PEOPLE[who as keyof typeof PEOPLE];
    state.user = { id: ids[who], email: `${who.toLowerCase()}@ejemplo.cl`, role: person.role, name: who, isApiToken: false };
  }
}

const req = (url: string, method = 'GET', body?: unknown) => new NextRequest(`http://localhost${url}`, {
  method,
  headers: { 'content-type': 'application/json' },
  body: body === undefined ? undefined : JSON.stringify(body),
});
const p = (id: string) => ({ params: Promise.resolve({ id }) });
const general = { tableOrView: 'ventas', metrics: [{ field: 'monto', aggregation: 'sum', alias: 'total' }] };
let qc: typeof general;

let n = 0;
async function newDashboard(shared = true) {
  const [d] = await db.insert(schema.biDashboards).values({ code: `M${++n}`, workspaceId: ws, name: 'M' }).returning();
  const [c] = await db.insert(schema.biCards)
    .values({ code: 'K001', dashboardId: d.id, name: 'Total', chartType: 'kpi', sourceType: 'local_baserow', queryConfigJson: qc }).returning();
  if (shared) {
    await db.insert(schema.dashboardShares).values([
      { dashboardId: d.id, email: 'lector@ejemplo.cl', role: 'lector' },
      { dashboardId: d.id, email: 'propietario@ejemplo.cl', role: 'propietario' },
    ]);
  }
  return { d: d.id, c: c.id };
}

beforeAll(async () => {
  [{ id: ws }] = await db.insert(schema.workspaces).values({ name: 'A', slug: 'a' }).returning();
  [{ id: other }] = await db.insert(schema.workspaces).values({ name: 'B', slug: 'b' }).returning();
  for (const [k, u] of Object.entries(PEOPLE)) {
    const [row] = await db.insert(schema.users)
      .values({ email: `${k.toLowerCase()}@ejemplo.cl`, name: k, role: u.role as any }).returning();
    ids[k] = row.id;
    if (u.ws) await db.insert(schema.workspaceMembers).values({ workspaceId: ws, userId: row.id, role: u.ws });
  }
  [{ id: foreignFolder }] = await db.insert(schema.biFolders).values({ workspaceId: other, name: 'Ajena' }).returning();
  const [base] = await db.insert(schema.bases).values({ workspaceId: other, name: 'Base ajena' }).returning();
  const [table] = await db.insert(schema.tables).values({ baseId: base.id, name: 'x' }).returning();
  foreignView = `bi_views.tbl_x_${table.id.slice(0, 8)}`;
  const [ownBase] = await db.insert(schema.bases).values({ workspaceId: ws, name: 'Base' }).returning();
  const [ownTable] = await db.insert(schema.tables).values({ baseId: ownBase.id, name: 'ventas' }).returning();
  const view = `bi_views.tbl_ventas_${ownTable.id.slice(0, 8)}`;
  qc = { ...general, tableOrView: view };
  await state.testDb.client.exec(`CREATE TABLE ventas (monto int); INSERT INTO ventas VALUES (10);
    CREATE SCHEMA IF NOT EXISTS bi_views; CREATE VIEW ${view} AS SELECT * FROM ventas;`);
});

// quién, ver, editar, borrar, compartir
const MATRIX: [Who, boolean, boolean, boolean, boolean][] = [
  ['superadmin', true, true, true, true],
  ['owner', true, true, true, true],
  ['admin', true, true, true, true],
  ['editor', true, true, false, false],
  ['viewer', true, false, false, false],
  ['sinPertenencia', false, false, false, false],
  ['pending', false, false, false, false],
  ['lector', true, false, false, false],
  ['propietario', true, true, false, true],
  ['tokenLectura', true, false, false, false],
  ['tokenEscritura', true, true, false, false],
  ['tokenRestringido', true, false, false, false],
  ['tokenBorrado', true, true, true, false],
  ['tokenAjeno', false, false, false, false],
];

describe.each(MATRIX)('%s', (who, view, edit, del, share) => {
  const status = (allowed: boolean, ok = 200) => (allowed ? ok : view ? 403 : 404);

  it('ver: listado, detalle y consulta de la tarjeta', async () => {
    const { d, c } = await newDashboard();
    as(who);
    const list = await (await dashboardsRoute.GET(req('/api/bi/dashboards'))).json();
    expect(list.dashboards.some((x: any) => x.id === d)).toBe(view);
    const detail = await dashboardRoute.GET(req(`/api/bi/dashboards/${d}`), p(d));
    expect(detail.status).toBe(status(view));
    if (view) expect((await detail.json()).dashboard.access).toMatchObject({ canEdit: edit, canDelete: del, canShare: share });
    const query = await queryRoute.POST(req('/api/bi/query', 'POST', { cardId: c, useCache: false, queryConfig: qc }));
    // Un token restringido ve la tarjeta, pero no los datos de una tabla fuera de su lista.
    expect(query.status).toBe(who === 'tokenRestringido' ? 403 : status(view));
  });

  it('editar y borrar: dashboard y tarjetas', async () => {
    const { d, c } = await newDashboard();
    as(who);
    expect((await dashboardRoute.PATCH(req(`/api/bi/dashboards/${d}`, 'PATCH', { name: 'x' }), p(d))).status).toBe(status(edit));
    expect((await cardRoute.PATCH(req(`/api/bi/cards/${c}`, 'PATCH', { name: 'x' }), p(c))).status).toBe(status(edit));
    expect((await cardRoute.DELETE(req(`/api/bi/cards/${c}`, 'DELETE'), p(c))).status).toBe(status(edit));
    expect((await dashboardRoute.DELETE(req(`/api/bi/dashboards/${d}`, 'DELETE'), p(d))).status).toBe(status(del));
  });

  it('compartir', async () => {
    const { d } = await newDashboard();
    as(who);
    expect((await sharesRoute.GET(req(`/api/bi/dashboards/${d}/shares`), p(d))).status).toBe(status(share));
  });
});

describe('crear', () => {
  const create = async (who: Who, body: object = {}) => {
    as(who);
    const card = await newDashboard();
    as(who);
    return {
      dashboard: (await dashboardsRoute.POST(req('/api/bi/dashboards', 'POST', { name: 'n', code: `C${++n}`, ...body }))).status,
      folder: (await foldersRoute.POST(req('/api/bi/folders', 'POST', { name: 'n', ...body }))).status,
      card: (await cardsRoute.POST(req('/api/bi/cards', 'POST', { dashboardId: card.d, name: 'n', chartType: 'kpi' }))).status,
    };
  };

  it.each(['superadmin', 'owner', 'admin', 'editor', 'tokenEscritura'] as const)('%s crea', async (who) => {
    expect(await create(who, { workspaceId: ws })).toEqual({ dashboard: 201, folder: 201, card: 201 });
  });

  it.each(['viewer', 'tokenLectura', 'tokenRestringido'] as const)('%s no crea', async (who) => {
    expect(await create(who, { workspaceId: ws })).toEqual({ dashboard: 403, folder: 403, card: 403 });
  });

  it.each(['sinPertenencia', 'tokenAjeno'] as const)('%s no crea en un workspace ajeno', async (who) => {
    expect(await create(who, { workspaceId: ws })).toEqual({ dashboard: 404, folder: 404, card: 404 });
  });

  it('un propietario invitado no define consultas nuevas', async () => {
    const { d } = await newDashboard();
    as('propietario');
    expect((await cardsRoute.POST(req('/api/bi/cards', 'POST', { dashboardId: d, name: 'n', chartType: 'kpi' }))).status).toBe(403);
  });

  it('no usa carpetas ni workspaces ajenos', async () => {
    const { d } = await newDashboard();
    as('editor');
    expect((await dashboardsRoute.POST(req('/api/bi/dashboards', 'POST', { workspaceId: other }))).status).toBe(404);
    expect((await dashboardsRoute.POST(req('/api/bi/dashboards', 'POST', { folderId: foreignFolder }))).status).toBe(400);
    expect((await foldersRoute.POST(req('/api/bi/folders', 'POST', { name: 'n', parentId: foreignFolder }))).status).toBe(400);
    expect((await dashboardRoute.PATCH(req(`/api/bi/dashboards/${d}`, 'PATCH', { folderId: foreignFolder }), p(d))).status).toBe(400);
    const folders = await (await foldersRoute.GET(req('/api/bi/folders'))).json();
    expect(folders.folders.some((f: any) => f.id === foreignFolder)).toBe(false);
  });

  it('una tarjeta no puede apuntar a una tabla de otro workspace', async () => {
    const { d, c } = await newDashboard();
    as('editor');
    const queryConfigJson = { tableOrView: foreignView };
    expect((await cardRoute.PATCH(req(`/api/bi/cards/${c}`, 'PATCH', { queryConfigJson }), p(c))).status).toBe(404);
    expect((await cardsRoute.POST(req('/api/bi/cards', 'POST', { dashboardId: d, name: 'n', chartType: 'kpi', queryConfigJson }))).status).toBe(404);
  });
});

describe('consultas sin permiso de edición', () => {
  it.each(['viewer', 'lector'] as const)('%s ejecuta solo la consulta guardada', async (who) => {
    const { c } = await newDashboard();
    as(who);
    const res = await queryRoute.POST(req('/api/bi/query', 'POST', {
      cardId: c, useCache: false, queryConfig: { tableOrView: foreignView, metrics: [] },
    }));
    expect((await res.json()).data[0].total).toBeDefined();
  });

  it.each(['viewer', 'sinPertenencia', 'tokenRestringido'] as const)('%s no envía consultas libres a tablas generales', async (who) => {
    as(who);
    expect((await queryRoute.POST(req('/api/bi/query', 'POST', { queryConfig: general }))).status).toBe(403);
  });
});

describe('publicación', () => {
  it('no se gestiona desde fuera del workspace', async () => {
    const { d } = await newDashboard();
    for (const who of ['sinPertenencia', 'tokenAjeno'] as const) {
      as(who);
      expect((await publicRoute.GET(req(`/api/bi/dashboards/${d}/public`), p(d))).status).toBe(404);
    }
  });
});
