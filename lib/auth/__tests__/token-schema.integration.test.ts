import { createHash, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { eq } from 'drizzle-orm';
import * as s from '@/db/schema';
import { createTestDb } from './pglite-db';
import * as bases from '@/app/api/database/bases/route';
import * as tables from '@/app/api/database/tables/route';
import * as table from '@/app/api/database/tables/[tableId]/route';
import * as fields from '@/app/api/database/fields/table/[tableId]/route';
import * as field from '@/app/api/database/fields/[fieldId]/route';
import * as hooks from '@/app/api/database/webhooks/table/[tableId]/route';

const state = vi.hoisted(() => ({ database: null as Awaited<ReturnType<typeof createTestDb>> | null }));
vi.mock('@/db', async () => ({
  schema: await vi.importActual('@/db/schema'),
  db: new Proxy({}, { get(_, key) {
    const db = state.database!.db;
    const value = Reflect.get(db, key);
    return typeof value === 'function' ? value.bind(db) : value;
  } }),
}));

const grants = {
  conEsquema: { tables: 'all', mode: 'read_write', schema: true },
  sinEsquema: { tables: 'all', mode: 'read_write' },
  esquemaTexto: { tables: 'all', mode: 'read_write', schema: 'true' },
  soloLectura: { tables: 'all', mode: 'read', schema: true },
  acotado: { tables: [] as string[], mode: 'read_write', schema: true },
};
type Who = keyof typeof grants;
const keys = new Map<Who, string>();
const ctx = <T>(params: T) => ({ params: Promise.resolve(params) });
const req = (who: Who, method: string, body?: unknown, path = 'database/tables') =>
  new NextRequest('http://localhost/api/' + path, {
    method, headers: { authorization: 'Bearer ' + keys.get(who) }, body: JSON.stringify(body),
  });

let own: { ws: string; base: string };
let other: typeof own;

beforeAll(async () => {
  state.database = await createTestDb();
  const db = state.database.db;
  const seed = async (slug: string) => {
    const [ws] = await db.insert(s.workspaces).values({ slug, name: slug }).returning();
    const [base] = await db.insert(s.bases).values({ workspaceId: ws.id, name: slug }).returning();
    return { ws: ws.id, base: base.id };
  };
  own = await seed('propio');
  other = await seed('ajeno');
  for (const [name, permissions] of Object.entries(grants)) {
    const key = randomUUID();
    keys.set(name as Who, key);
    await db.insert(s.apiTokens).values({ name, prefix: key.slice(0, 8), workspaceId: own.ws,
      tokenHash: createHash('sha256').update(key).digest('hex'), permissions });
  }
}, 30000);
afterAll(async () => { await state.database?.client.close(); });

it('con schema crea tabla (con y sin baseId) y le agrega campos', async () => {
  for (const baseId of [own.base, undefined]) {
    const response = await tables.POST(req('conEsquema', 'POST', { name: 'Nueva', baseId }));
    expect(response.status).toBe(201);
    const created = await response.json();
    expect(created.baseId).toBe(own.base);
    const added = await fields.POST(req('conEsquema', 'POST', { name: 'Monto', type: 'number' }), ctx({ tableId: created.id }));
    expect(added.status).toBe(201);
  }
});

it.each(['sinEsquema', 'esquemaTexto', 'soloLectura', 'acotado'] as const)('%s no crea tablas', async who => {
  for (const baseId of [own.base, undefined]) {
    const response = await tables.POST(req(who, 'POST', { name: 'No', baseId }));
    expect(response.status).toBe(403);
    expect((await response.json()).error).toBe('TABLE_FORBIDDEN');
  }
});

it('con schema no sale de su workspace', async () => {
  expect((await tables.POST(req('conEsquema', 'POST', { name: 'No', baseId: other.base }))).status).toBe(404);
  expect(await state.database!.db.select().from(s.tables).where(eq(s.tables.baseId, other.base))).toEqual([]);
});

it('con schema sigue sin poder borrar ni administrar', async () => {
  const created = await (await tables.POST(req('conEsquema', 'POST', { name: 'Fija', baseId: own.base }))).json();
  const target = ctx({ tableId: created.id });
  expect((await table.DELETE(req('conEsquema', 'DELETE'), target)).status).toBe(403);
  expect((await table.PATCH(req('conEsquema', 'PATCH', { name: 'Otra' }), target)).status).toBe(403);
  expect((await field.DELETE(req('conEsquema', 'DELETE'), ctx({ fieldId: created.primaryFieldId }))).status).toBe(403);
  expect((await hooks.POST(req('conEsquema', 'POST', {}), target)).status).toBe(403);
  expect((await bases.POST(req('conEsquema', 'POST', { name: 'No' }))).status).toBe(403);
  expect((await bases.DELETE(req('conEsquema', 'DELETE', undefined, 'database/bases?id=' + own.base))).status).toBe(403);
});
