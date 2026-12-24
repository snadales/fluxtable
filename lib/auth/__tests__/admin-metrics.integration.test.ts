import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import * as s from '@/db/schema';
import { createTestDb } from './pglite-db';
import { GET as metrics } from '@/app/api/admin/metrics/route';
import { GET as adminUsers } from '@/app/api/admin/users/route';

const state = vi.hoisted(() => ({ database: null as Awaited<ReturnType<typeof createTestDb>> | null }));
vi.mock('@/db', async () => ({
  schema: await vi.importActual('@/db/schema'),
  db: new Proxy({}, { get(_, key) {
    const db = state.database!.db;
    const value = Reflect.get(db, key);
    return typeof value === 'function' ? value.bind(db) : value;
  } }),
}));
const guard = vi.hoisted(() => ({ role: 'superadmin' }));
vi.mock('@/lib/auth/auth-guard', () => ({
  requireSuperadmin: async () => guard.role === 'superadmin'
    ? { authenticated: true, user: { id: 'admin', role: 'superadmin' } }
    : { authenticated: false, response: Response.json({ error: 'FORBIDDEN' }, { status: 403 }) },
}));

const request = () => new NextRequest('http://localhost/api/admin/metrics');
const read = async () => (await metrics(request())).json();
const db = () => state.database!.db;
let tableId: string;
let workspaceId: string;

beforeAll(async () => { state.database = await createTestDb(); });
afterAll(async () => { await state.database!.client.close(); });

it('con la base vacía devuelve ceros y ninguna actividad', async () => {
  const body = await read();
  expect(body.totals).toEqual({ users: 0, workspaces: 0, modules: 0, tables: 0, records: 0 });
  expect(body.newUsers).toEqual({ last24h: 0, last7d: 0, last30d: 0 });
  expect(body.activity).toEqual([]);
  expect(body.workspaces).toEqual([]);
  expect(body).not.toHaveProperty('activeUsers');
});

it('cuenta exactamente lo que hay, sin lo borrado', async () => {
  const ago = (days: number) => new Date(Date.now() - days * 86_400_000);
  const [user] = await db().insert(s.users).values([
    { email: 'ana@example.test', createdAt: ago(0) },
    { email: 'beto@example.test', createdAt: ago(3) },
    { email: 'carla@example.test', createdAt: ago(90) },
  ]).returning();
  const [ws, gone] = await db().insert(s.workspaces).values([
    { name: 'Uno', slug: 'uno' }, { name: 'Borrado', slug: 'borrado', deletedAt: new Date() },
  ]).returning();
  workspaceId = ws.id;
  await db().insert(s.workspaceMembers).values({ workspaceId, userId: user.id, role: 'owner' });
  const [base, , orphanBase] = await db().insert(s.bases).values([
    { workspaceId, name: 'Módulo' },
    { workspaceId, name: 'Módulo borrado', deletedAt: new Date() },
    { workspaceId: gone.id, name: 'De un espacio borrado' },
  ]).returning();
  const [table, , orphanTable] = await db().insert(s.tables).values([
    { baseId: base.id, name: 'Tabla' },
    { baseId: base.id, name: 'Tabla borrada', deletedAt: new Date() },
    { baseId: orphanBase.id, name: 'Huérfana' },
  ]).returning();
  tableId = table.id;
  await db().insert(s.records).values([
    { tableId }, { tableId }, { tableId, deletedAt: new Date() }, { tableId: orphanTable.id },
  ]);
  const audit = { workspaceId, tableId, recordId: tableId, actorType: 'user' as const, actorId: user.id };
  await db().insert(s.auditLogs).values([
    { ...audit, action: 'update' },
    { ...audit, action: 'create' },
    { ...audit, action: 'update', createdAt: ago(60) },
    { ...audit, action: 'create', changedFields: { publicLink: { old: null, new: {} } } },
  ]);

  const body = await read();
  expect(body.totals).toEqual({ users: 3, workspaces: 1, modules: 1, tables: 1, records: 2 });
  expect(body.newUsers).toEqual({ last24h: 1, last7d: 2, last30d: 2 });
  expect(body.activity).toHaveLength(30);
  expect(body.activity.reduce((n: number, a: { edits: number }) => n + a.edits, 0)).toBe(2);
  expect(body.workspaces).toEqual([expect.objectContaining(
    { name: 'Uno', members: ['ana@example.test'], modules: 1, records: 2, storageBytes: 0 })]);
});

it('agrupa la actividad por día de Chile, no de UTC', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  try {
    vi.setSystemTime(new Date('2027-06-15T18:00:00Z'));
    // 02:00 UTC del 10 de junio es todavía el 9 en Santiago.
    await db().insert(s.auditLogs).values({ workspaceId, tableId, recordId: tableId,
      action: 'update', actorType: 'system', actorId: 'x', createdAt: new Date('2027-06-10T02:00:00Z') });
    const body = await read();
    const byDay = Object.fromEntries(body.activity.map((a: { date: string; edits: number }) => [a.date, a.edits]));
    expect(byDay['2027-06-09']).toBe(1);
    expect(byDay['2027-06-10']).toBe(0);
    expect(body.activity.at(-1).date).toBe('2027-06-15');
  } finally {
    vi.useRealTimers();
  }
});

it('crear un registro aumenta el conteo en uno', async () => {
  const before = (await read()).totals.records;
  await db().insert(s.records).values({ tableId });
  expect((await read()).totals.records).toBe(before + 1);
});

it('la lista de usuarios no inventa espacios ni fechas', async () => {
  const body = await (await adminUsers(request())).json();
  const beto = body.find((u: { email: string }) => u.email === 'beto@example.test');
  expect(beto.workspaces).toEqual([]);
  expect(Date.now() - Date.parse(beto.signedUp)).toBeGreaterThan(2 * 86_400_000);
  expect(beto).not.toHaveProperty('lastLogin');
  expect(beto).not.toHaveProperty('is2FA');
});

it('un usuario común recibe 403', async () => {
  guard.role = 'member';
  expect((await metrics(request())).status).toBe(403);
  guard.role = 'superadmin';
});
