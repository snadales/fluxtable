import * as viewRoute from '@/app/api/database/views/table/[tableId]/[viewId]/route';
import { createHash, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { eq } from 'drizzle-orm';
import * as s from '@/db/schema';
import { createTestDb } from './pglite-db';
import * as catalog from '@/app/api/business/catalog/route';
import * as members from '@/app/api/database/workspaces/[id]/members/route';
import * as workspaces from '@/app/api/database/workspaces/route';
import * as bases from '@/app/api/database/bases/route';
import * as tables from '@/app/api/database/tables/route';
import * as table from '@/app/api/database/tables/[tableId]/route';
import * as snapshots from '@/app/api/database/snapshots/table/[tableId]/route';
import * as snapshot from '@/app/api/database/snapshots/[snapshotId]/route';
import * as restore from '@/app/api/database/snapshots/[snapshotId]/restore/route';
import * as rows from '@/app/api/database/rows/table/[tableId]/route';
import * as row from '@/app/api/database/rows/table/[tableId]/[rowId]/route';
import * as views from '@/app/api/database/views/table/[tableId]/route';
import * as fields from '@/app/api/database/fields/table/[tableId]/route';
import * as field from '@/app/api/database/fields/[fieldId]/route';
import * as hooks from '@/app/api/database/webhooks/table/[tableId]/route';
import * as hook from '@/app/api/database/webhooks/[webhookId]/route';
import * as probe from '@/app/api/database/webhooks/[webhookId]/test/route';
import * as trash from '@/app/api/v1/trash/route';
import * as audit from '@/app/api/v1/audit-logs/route';
import * as upload from '@/app/api/v1/attachments/upload/route';
import * as attachment from '@/app/api/v1/attachments/[id]/route';
import * as calendar from '@/app/api/v1/calendar/ical/route';
import * as comments from '@/app/api/comments/route';
import * as comment from '@/app/api/comments/[id]/route';
import * as query from '@/app/api/bi/query/route';
import * as sync from '@/app/api/admin/bi/sync-views/route';
import * as evaluate from '@/app/api/bi/alerts/evaluate/route';
import { defaultStorage } from '@/lib/storage';

const state = vi.hoisted(() => ({ database: null as Awaited<ReturnType<typeof createTestDb>> | null }));
vi.mock('@/db', async () => ({
  schema: await vi.importActual('@/db/schema'),
  db: new Proxy({}, { get(_, key) {
    const db = state.database!.db;
    const value = Reflect.get(db, key);
    return typeof value === 'function' ? value.bind(db) : value;
  } }),
}));
vi.mock('@/lib/storage', () => ({ defaultStorage: {
  read: vi.fn(async () => Buffer.from('datos')),
  upload: vi.fn(async () => ({ storagePath: 'fixture', safeFilename: 'f.txt', fileSize: 5 })),
} }));
vi.mock('@/lib/bi/generators/views-generator', () => ({ BiViewsGenerator: { syncAllViews: async () => [] } }));
vi.mock('@/lib/webhook-dispatcher', async (original) => ({
  ...await original<typeof import('@/lib/webhook-dispatcher')>(), triggerTableWebhooks: vi.fn(), testWebhook: async () => ({ success: true }),
}));

const roles = ['owner', 'admin', 'editor', 'viewer'] as const;
const tokens = new Map<string, string>();
const users = new Map<string, string>();
const ctx = <T>(params: T) => ({ params: Promise.resolve(params) });
function req(who: string, method = 'GET', body?: unknown, path = 'database/workspaces') {
  const token = tokens.get(who);
  return new NextRequest('http://localhost/api/' + path, {
    method, headers: token ? { authorization: 'Bearer ' + token } : { cookie: 'fluxtable_session=' + who },
    body: body instanceof FormData ? body : JSON.stringify(body),
  });
}

async function seed(slug: string) {
  const db = state.database!.db;
  const [ws] = await db.insert(s.workspaces).values({ slug, name: slug }).returning();
  const [base] = await db.insert(s.bases).values({ workspaceId: ws.id, name: slug }).returning();
  const [t] = await db.insert(s.tables).values({ baseId: base.id, name: slug }).returning();
  const [f] = await db.insert(s.fields).values({ tableId: t.id, name: slug, type: 'attachment' }).returning();
  const [row] = await db.insert(s.records).values({ tableId: t.id, data: {} }).returning();
  await db.insert(s.records).values({ tableId: t.id, data: {}, deletedAt: new Date() });
  await db.insert(s.auditLogs).values({ tableId: t.id, workspaceId: ws.id, recordId: row.id,
    action: 'create', actorType: 'system', actorId: slug });
  const [file] = await db.insert(s.recordAttachments).values({
    recordId: row.id, fieldId: f.id, filename: 'f.txt', safeFilename: 'f.txt',
    storagePath: 'fixture', fileSize: 5, mimeType: 'text/html',
  }).returning();
  const [snap] = await db.insert(s.snapshots).values({ tableId: t.id, name: slug, data: {} }).returning();
  return { ws, base, t, f, row, file, snap };
}
let a: Awaited<ReturnType<typeof seed>>;
let b: typeof a;
let ownerId: string;
beforeAll(async () => {
  vi.stubEnv('FLUXTABLE_WEBHOOK_HOSTS', 'endpoint.invalid');
  state.database = await createTestDb();
  const db = state.database.db;
  a = await seed('propio');
  b = await seed('ajeno');
  for (const name of [...roles, 'externo', 'shared', 'superadmin', 'pending'] as const) {
    const [user] = await db.insert(s.users).values({ name, email: name + '@example.test',
      role: name === 'shared' || name === 'superadmin' || name === 'pending' ? name : 'member' }).returning();
    users.set(name, user.id);
    await db.insert(s.sessions).values({ sessionToken: name, userId: user.id, expiresAt: new Date(Date.now() + 120000) });
  }
  for (const role of roles) {
    const [member] = await db.insert(s.workspaceMembers).values({
      workspaceId: a.ws.id, userId: users.get(role)!, role,
    }).returning();
    if (role === 'owner') ownerId = member.id;
  }
  for (const name of ['lectura', 'escritura', 'otraTabla']) {
    const key = randomUUID();
    tokens.set(name, key);
    await db.insert(s.apiTokens).values({ name, prefix: key.slice(0, 8), workspaceId: a.ws.id,
      tokenHash: createHash('sha256').update(key).digest('hex'),
      permissions: { tables: name === 'escritura' ? 'all' : [name === 'lectura' ? a.t.id : b.t.id],
        mode: name === 'lectura' ? 'read' : 'read_write' } });
  }
}, 30000);
afterAll(async () => { vi.unstubAllEnvs(); await state.database?.client.close(); });

it.each(roles)('%s cumple la matriz de miembros, catálogo, auditoría y papelera', async who => {
  const admin = who === 'admin' || who === 'owner';
  const target = ctx({ id: a.ws.id });
  const list = await workspaces.GET(req(who));
  const data = await list.json();
  expect(data.map((w: typeof a.ws) => w.id)).toEqual([a.ws.id]);
  expect(data[0].members.length > 0).toBe(admin);
  expect((await members.GET(req(who), target)).status).toBe(admin ? 200 : 403);
  const add = await members.POST(req(who, 'POST', { email: who + '2@example.test' }), target);
  expect(add.status).toBe(admin ? 200 : 403);
  const id = (await add.json()).member?.id || randomUUID();
  expect((await members.DELETE(req(who, 'DELETE', undefined, '?memberId=' + id), target)).status).toBe(admin ? 200 : 403);
  for (const route of [bases, tables]) {
    const rows = await (await route.GET(req(who))).json();
    expect(rows.map((r: typeof a.t) => r.name)).toEqual(['propio']);
  }
  expect((await table.GET(req(who), ctx({ tableId: a.t.id }))).status).toBe(200);
  expect((await table.PATCH(req(who, 'PATCH', { name: 'propio' }), ctx({ tableId: a.t.id }))).status).toBe(admin ? 200 : 403);
  const logs = await audit.GET(req(who));
  expect(logs.status).toBe(admin ? 200 : 403);
  if (admin) expect((await logs.json()).logs.map((l: typeof a.row) => l.tableId)).toEqual([a.t.id]);
  const bin = await trash.GET(req(who));
  expect(bin.status).toBe(who === 'viewer' ? 403 : 200);
  if (bin.ok) expect((await bin.json()).trash.map((r: typeof a.row) => r.tableId)).toEqual([a.t.id]);
});

it.each(['editor', 'viewer', 'externo', 'shared', 'pending', 'escritura'])('impide autoascenso de %s', async who => {
  const target = ctx({ id: a.ws.id });
  const res = await members.POST(req(who, 'POST', { email: who + '@example.test', role: 'owner' }), target);
  expect(res.status).toBe(who === 'externo' ? 404 : 403);
});
it('admin no concede ni modifica owner y se conserva el último propietario', async () => {
  const target = ctx({ id: a.ws.id });
  for (const [email, role] of [['admin', 'owner'], ['owner', 'viewer'], ['nuevo', 'owner']]) {
    expect((await members.POST(req('admin', 'POST', { email: email + '@example.test', role }), target)).status).toBe(403);
  }
  expect((await members.POST(req('owner', 'POST', { email: 'x@example.test', role: 'superadmin' }), target)).status).toBe(400);
  for (const who of ['admin', 'owner']) {
    expect((await members.DELETE(req(who, 'DELETE', undefined, '?memberId=' + ownerId), target)).status).toBe(who === 'admin' ? 403 : 409);
  }
});
it('no enumera ni altera recursos ajenos por ID', async () => {
  const target = ctx({ tableId: b.t.id });
  const snap = ctx({ snapshotId: b.snap.id });
  const get = () => req('owner');
  const post = (body: object) => req('owner', 'POST', body);
  expect.soft((await members.GET(get(), ctx({ id: b.ws.id }))).status).toBe(404);
  expect.soft((await table.GET(get(), target)).status).toBe(404);
  expect.soft((await bases.PATCH(req('owner', 'PATCH', { id: b.base.id, name: 'otro' }))).status).toBe(404);
  expect.soft((await tables.POST(post({ baseId: b.base.id, name: 'otro' }))).status).toBe(404);
  expect.soft((await bases.POST(post({ workspaceId: b.ws.id, name: 'otro' }))).status).toBe(404);
  expect.soft((await snapshots.GET(get(), target)).status).toBe(404);
  expect.soft((await snapshots.POST(post({}), target)).status).toBe(404);
  expect.soft((await snapshot.GET(get(), snap)).status).toBe(404);
  expect.soft((await restore.POST(post({}), snap)).status).toBe(404);
  expect.soft((await snapshot.DELETE(req('owner', 'DELETE'), snap)).status).toBe(404);
  expect.soft((await calendar.GET(req('owner', 'GET', undefined, '?tableId=' + b.t.id))).status).toBe(404);
  expect.soft((await table.DELETE(req('owner', 'DELETE'), target)).status).toBe(404);
  expect.soft((await bases.DELETE(req('owner', 'DELETE', undefined, '?id=' + b.base.id))).status).toBe(404);
});

it.each(roles)('%s respeta permisos de campos, snapshots y webhooks', async who => {
  const admin = who === 'owner' || who === 'admin';
  const target = ctx({ tableId: a.t.id });
  const db = state.database!.db;
  const [f] = await db.insert(s.fields).values({ tableId: a.t.id, name: who, type: 'text' }).returning();
  const fid = ctx({ fieldId: f.id });
  expect((await field.PATCH(req(who, 'PATCH', { width: 120 }), fid)).status).toBe(who === 'viewer' ? 403 : 200);
  expect.soft((await field.DELETE(req(who, 'DELETE'), fid)).status).toBe(admin ? 200 : 403);
  const snap = ctx({ snapshotId: a.snap.id });
  expect.soft((await snapshots.GET(req(who), target)).status).toBe(admin ? 200 : 403);
  expect.soft((await snapshots.POST(req(who, 'POST', {}), target)).status).toBe(admin ? 201 : 403);
  expect.soft((await snapshot.GET(req(who), snap)).status).toBe(admin ? 200 : 403);
  const body = { name: who, url: 'https://endpoint.invalid' };
  const [h] = await db.insert(s.webhooks).values({ tableId: a.t.id, ...body }).returning();
  const hid = ctx({ webhookId: h.id });
  expect.soft((await hooks.GET(req(who), target)).status).toBe(admin ? 200 : 403);
  expect.soft((await hooks.POST(req(who, 'POST', body), target)).status).toBe(admin ? 201 : 403);
  expect.soft((await hook.GET(req(who), hid)).status).toBe(admin ? 200 : 403);
  expect.soft((await hook.PATCH(req(who, 'PATCH', body), hid)).status).toBe(admin ? 200 : 403);
  expect.soft((await probe.POST(req(who, 'POST'), hid)).status).toBe(admin ? 200 : 403);
  expect.soft((await hook.DELETE(req(who, 'DELETE'), hid)).status).toBe(admin ? 204 : 403);
});

function form(recordId = a.row.id, fieldId = a.f.id, name = 'file.txt') {
  const data = new FormData();
  data.append('file', new File(['datos'], name, { type: 'text/html' }));
  data.append('recordId', recordId);
  data.append('fieldId', fieldId);
  return data;
}
it.each([...roles, 'lectura', 'escritura'])('%s solo accede a adjuntos vinculados y permitidos', async who => {
  const read = await attachment.GET(req(who), ctx({ id: a.file.id }));
  expect(read.status).toBe(200);
  expect.soft(read.headers.get('cache-control')).toBe('private, no-store');
  expect.soft(read.headers.get('content-disposition')).toMatch(/^attachment/);
  expect.soft(read.headers.get('content-type')).not.toBe('text/html');
  const res = await upload.POST(req(who, 'POST', form()));
  expect(res.status).toBe(['viewer', 'lectura'].includes(who) ? 403 : 201);
});
it('deniega nombres, adjuntos ajenos, huérfanos o cruzados antes del almacenamiento', async () => {
  vi.clearAllMocks();
  for (const id of ['f.txt', b.file.id, randomUUID()]) {
    expect.soft((await attachment.GET(req('editor'), ctx({ id }))).status).toBe(404);
  }
  expect.soft((await attachment.GET(req('otraTabla'), ctx({ id: a.file.id }))).ok).toBe(false);
  for (const data of [form('', ''), form(a.row.id, b.f.id), form(b.row.id, b.f.id), form(a.row.id, a.f.id, 'x.png')]) {
    expect.soft((await upload.POST(req('editor', 'POST', data))).ok).toBe(false);
  }
  expect(defaultStorage.read).not.toHaveBeenCalled();
  expect(defaultStorage.upload).not.toHaveBeenCalled();
});

it('deriva la autoría de la sesión, protege comentarios y verifica el destino', async () => {
  const body = { targetId: a.row.id, targetType: 'row', authorName: 'otro', authorEmail: 'otro@example.test', content: 'Hola' };
  const created = await comments.POST(req('editor', 'POST', body));
  expect(created.status).toBe(201);
  const item = await created.json();
  expect.soft(item).toMatchObject({ userId: users.get('editor'), authorName: 'editor', authorEmail: 'editor@example.test' });
  const target = ctx({ id: item.id });
  expect.soft((await comments.POST(req('viewer', 'POST', body))).status).toBe(403);
  expect.soft((await comments.GET(req('externo', 'GET', undefined, '?targetType=row&targetId=' + a.row.id))).status).toBe(404);
  expect.soft((await comment.PATCH(req('viewer', 'PATCH', { content: 'cambio' }), target)).status).toBe(403);
  expect.soft((await comment.PATCH(req('editor', 'PATCH', { content: 'cambio' }), target)).status).toBe(200);
  expect.soft((await comment.DELETE(req('externo', 'DELETE'), target)).status).toBe(404);
  expect.soft((await comment.DELETE(req('admin', 'DELETE'), target)).status).toBe(200);
});

it('reserva SQL libre y administración BI al superadmin humano', async () => {
  for (const who of ['owner', 'escritura', 'superadmin']) {
    const post = () => req(who, 'POST', { rawSql: 'SELECT 1' });
    const expected = who === 'superadmin' ? 200 : 403;
    expect.soft((await query.POST(post())).status).toBe(expected);
    expect.soft((await sync.POST(post())).status).toBe(expected);
    expect.soft((await evaluate.POST(post())).status).toBe(expected);
  }
});
it('iCal exige acceso a la tabla incluso sin cookie y admite token limitado', async () => {
  const feed = (who: string) => calendar.GET(req(who, 'GET', undefined, 'v1/calendar/ical?tableId=' + a.t.id));
  expect.soft((await feed('anon')).status).toBe(401);
  expect.soft((await feed('lectura')).status).toBe(200);
  expect.soft((await feed('otraTabla')).ok).toBe(false);
  expect.soft((await feed('viewer')).status).toBe(200);
});

it('exige administración al crear, restaurar o eliminar recursos y descarta workspaces eliminados', async () => {
  expect((await workspaces.POST(req('viewer', 'POST', { name: 'nuevo' }))).status).toBe(403);
  const db = state.database!.db;
  const [copy] = await db.insert(s.snapshots).values({ tableId: a.t.id, name: 'copia', data: {} }).returning();
  const snap = ctx({ snapshotId: copy.id });
  expect((await restore.POST(req('editor', 'POST'), snap)).status).toBe(403);
  expect((await snapshot.DELETE(req('editor', 'DELETE'), snap)).status).toBe(403);
  expect((await snapshot.DELETE(req('admin', 'DELETE'), snap)).status).toBe(204);
  const deleted = await seed('eliminado');
  await db.update(s.workspaces).set({ deletedAt: new Date() }).where(eq(s.workspaces.id, deleted.ws.id));
  expect((await table.GET(req('superadmin'), ctx({ tableId: deleted.t.id }))).status).toBe(404);
  expect((await members.GET(req('superadmin'), ctx({ id: deleted.ws.id }))).status).toBe(404);
});

it('impide consultar tablas internas o vistas ajenas desde la API estructurada de BI', async () => {
  const run = (tableOrView: string) => query.POST(req('editor', 'POST', {
    queryConfig: { tableOrView, metrics: [{ aggregation: 'count' }] },
  }));
  expect((await run('workspace_members')).status).toBe(403);
  expect((await run('public."api_tokens"')).status).toBe(403);
  expect((await run('bi_views.tbl_ajeno_' + b.t.id.slice(0, 8))).status).toBe(404);
  expect((await run('ventas v')).status).toBe(400);
});

it.each(roles)('%s puede leer y solo editor o superior escribe filas, campos y vistas compartidas', async who => {
  const db = state.database!.db;
  const [t] = await db.insert(s.tables).values({ baseId: a.base.id, name: who }).returning();
  const target = ctx({ tableId: t.id });
  try {
    for (const route of [rows, fields, views]) {
      expect((await route.GET(req(who), target)).status).toBe(200);
    }
    const expected = who === 'viewer' ? 403 : 201;
    expect((await fields.POST(req(who, 'POST', { name: 'Texto' }), target)).status).toBe(expected);
    const view = { name: 'Vista', config: { filters: [], sorts: [], hiddenFieldIds: [] } };
    expect((await views.POST(req(who, 'POST', view), target)).status).toBe(expected);
    const res = await rows.POST(req(who, 'POST', { Texto: 'dato' }), target);
    expect(res.status).toBe(expected);
    const item = ctx({ tableId: t.id, rowId: (await res.json()).id ?? randomUUID() });
    expect((await row.DELETE(req(who, 'DELETE'), item)).status).toBe(who === 'viewer' ? 403 : 204);
  } finally {
    await db.delete(s.auditLogs).where(eq(s.auditLogs.tableId, t.id));
    await db.delete(s.tables).where(eq(s.tables.id, t.id));
  }
});

it('un propietario puede delegar y revocar la propiedad sin dejar el espacio sin dueño', async () => {
  const target = ctx({ id: a.ws.id });
  const assign = (role: string) => members.POST(req('owner', 'POST', { email: 'relevo@example.test', role }), target);
  const added = await assign('owner');
  expect(added.status).toBe(200);
  const { member } = await added.json();
  expect(member.role).toBe('owner');
  expect((await assign('viewer')).status).toBe(200);
  expect((await members.DELETE(req('admin', 'DELETE', undefined, '?memberId=' + member.id), target)).status).toBe(200);
  expect((await members.POST(req('owner', 'POST', { email: 'owner@example.test', role: 'editor' }), target)).status).toBe(409);
});

it('un administrador crea una base y una tabla y restaura una copia solo en su espacio', async () => {
  const base = { name: 'temporal', workspaceId: a.ws.id };
  expect((await bases.POST(req('editor', 'POST', base))).status).toBe(403);
  const created = await bases.POST(req('admin', 'POST', base));
  expect(created.status).toBe(201);
  const baseId = (await created.json()).id;
  const body = { baseId, name: 'temporal' };
  expect((await tables.POST(req('editor', 'POST', body))).status).toBe(403);
  const result = await tables.POST(req('admin', 'POST', body));
  expect(result.status).toBe(201);
  const target = ctx({ tableId: (await result.json()).id });
  const copy = await snapshots.POST(req('admin', 'POST', {}), target);
  expect(copy.status).toBe(201);
  const snap = ctx({ snapshotId: (await copy.json()).id });
  expect((await restore.POST(req('admin', 'POST'), snap)).status).toBe(200);
  expect((await table.DELETE(req('editor', 'DELETE'), target)).status).toBe(403);
  expect((await table.DELETE(req('admin', 'DELETE'), target)).status).toBe(200);
  const del = (who: string) => bases.DELETE(req(who, 'DELETE', undefined, '?id=' + baseId));
  expect((await del('editor')).status).toBe(403);
  expect((await del('admin')).status).toBe(200);
});

it('rechaza archivos con campo incompatible o borrado y no sirve HTML ni SVG en línea', async () => {
  const db = state.database!.db;
  const [f] = await db.insert(s.fields).values({ tableId: a.t.id, type: 'text', name: 'otro' }).returning();
  expect((await upload.POST(req('editor', 'POST', form(a.row.id, f.id)))).status).toBe(404);
  await db.update(s.fields).set({ type: 'attachment', deletedAt: new Date() }).where(eq(s.fields.id, f.id));
  expect((await upload.POST(req('editor', 'POST', form(a.row.id, f.id)))).status).toBe(404);
  for (const ext of ['html', 'svg']) {
    expect((await upload.POST(req('editor', 'POST', form(a.row.id, a.f.id, 'f.' + ext)))).status).toBe(400);
  }
});

it('no expone el catálogo a cuentas externas ni operaciones administrativas a tokens', async () => {
  for (const route of [workspaces, bases, tables]) {
    expect(await (await route.GET(req('externo'))).json()).toEqual([]);
  }
  const target = ctx({ tableId: a.t.id });
  expect((await hooks.GET(req('escritura'), target)).status).toBe(403);
  expect((await audit.GET(req('escritura'))).status).toBe(403);
  expect((await snapshots.POST(req('escritura', 'POST', {}), target)).status).toBe(403);
  expect((await members.GET(req('escritura'), ctx({ id: a.ws.id }))).status).toBe(403);
  expect((await attachment.GET(req('escritura'), ctx({ id: b.file.id }))).status).toBe(404);
});

it('aplica el mismo ámbito al catálogo de negocio, incluso con filtro explícito', async () => {
  const result = await catalog.GET(req('viewer'));
  expect((await result.json()).map((ws: typeof a.ws) => ws.id)).toEqual([a.ws.id]);
  const foreign = req('owner', 'GET', undefined, 'business/catalog?workspace_id=' + b.ws.id);
  expect((await catalog.GET(foreign)).status).toBe(404);
  expect((await catalog.GET(req('lectura'))).status).toBe(403);
});

it('firma y renueva adjuntos sin omitir la sesión, la pertenencia ni el vencimiento', async () => {
  const result = await upload.POST(req('editor', 'POST', form()));
  const { id, url } = await result.json();
  const target = ctx({ id });
  const read = (who: string, path: string, file = id) =>
    attachment.GET(req(who, 'GET', undefined, path.slice(5)), ctx({ id: file }));
  expect(url).toContain('signature=');
  expect((await read('viewer', url)).status).toBe(200);
  expect((await read('externo', url)).status).toBe(404);
  expect((await read('anon', url)).status).toBe(401);
  expect((await read('viewer', url, a.file.id)).status).toBe(404);
  expect((await read('viewer', url + '0')).status).toBe(404);
  expect((await attachment.POST(req('externo', 'POST'), target)).status).toBe(404);
  const renewed = await attachment.POST(req('viewer', 'POST'), target);
  expect((await renewed.json()).url).toContain('signature=');
  const now = Date.now();
  const clock = vi.spyOn(Date, 'now').mockReturnValue(now + 600000);
  try {
    expect((await read('viewer', url)).status).toBe(404);
  } finally {
    clock.mockRestore();
  }
});

it('restringe la creación y edición de webhooks a destinos HTTPS aprobados', async () => {
  const target = ctx({ tableId: a.t.id });
  const ok = await hooks.POST(req('owner', 'POST', { name: 'Prueba', url: 'https://endpoint.invalid' }), target);
  const webhook = ctx({ webhookId: (await ok.json()).id });
  for (const url of ['https://endpoint.invalid.ejemplo', 'https://endpoint.invalid@localhost', 'http://endpoint.invalid',
    'https://endpoint.invalid:8443', 'https://127.0.0.1']) {
    expect((await hooks.POST(req('admin', 'POST', { name: 'Prueba', url }), target)).status).toBe(400);
    expect((await hook.PATCH(req('admin', 'PATCH', { url }), webhook)).status).toBe(400);
  }
});

it.each(roles)('%s solo puede cambiar y borrar vistas compartidas desde editor', async who => {
  const [view] = await state.database!.db.insert(s.views).values({ name: who, tableId: a.t.id }).returning();
  const target = ctx({ tableId: a.t.id, viewId: view.id });
  const body = { name: 'Cambio', config: { filters: [], sorts: [], hiddenFieldIds: [] } };
  expect((await viewRoute.PATCH(req(who, 'PATCH', body), target)).status).toBe(who === 'viewer' ? 403 : 200);
  expect((await viewRoute.DELETE(req('externo', 'DELETE'), target)).status).toBe(404);
  expect((await viewRoute.DELETE(req(who, 'DELETE'), target)).status).toBe(who === 'viewer' ? 403 : 204);
});
