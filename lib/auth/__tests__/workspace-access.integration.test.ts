import { triggerTableWebhooks } from '@/lib/webhook-dispatcher';
import * as convert from '@/app/api/database/fields/[fieldId]/convert/route';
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

async function columnFixture(values: string[]) {
  const db = state.database!.db;
  const [t] = await db.insert(s.tables).values({ baseId: a.base.id, name: 'Importes' }).returning();
  const [f] = await db.insert(s.fields).values({ tableId: t.id, name: 'Monto', type: 'text' }).returning();
  const items = await db.insert(s.records).values(values.map(value => ({
    tableId: t.id, data: { [f.id]: value, otra: 'original' },
  }))).returning();
  const target = ctx({ fieldId: f.id });
  const run = (who: string, extra: object = {}) =>
    convert.POST(req(who, 'POST', { targetType: 'number', ...extra }), target);
  const copies = () => db.select().from(s.snapshots).where(eq(s.snapshots.tableId, t.id));
  const columns = () => db.select().from(s.fields).where(eq(s.fields.tableId, t.id));
  const read = async (idx = 0) => (await db.select().from(s.records).where(eq(s.records.id, items[idx].id)))[0];
  return { t, f, target, items, run, copies, columns, read, db };
}

it.each(roles)('%s convierte en el mismo campo y deshace sin reemplazar registros', async who => {
  const { f, items, run, copies, columns, read, db } = await columnFixture(['45%', '1.234,5', '', '2', '3', '4']);
  const preview = await run(who, { dryRun: true });
  if (who === 'viewer') {
    expect(preview.status).toBe(403);
    expect((await run(who)).status).toBe(403);
    return;
  }
  const report = await preview.json();
  expect(report).toMatchObject({ affected: 6, failed: 0 });
  expect(report.samples).toHaveLength(5);
  expect(await copies()).toHaveLength(0);
  expect((await read()).data[f.id]).toBe('45%');
  const result = await run(who, { revision: report.revision });
  expect(result.status).toBe(200);
  const { snapshotId } = await result.json();
  expect(await copies()).toHaveLength(1);
  expect(await columns()).toMatchObject([{ id: f.id, type: 'number' }]);
  expect((await read()).data[f.id]).toBe(45);
  expect((await read(1)).data[f.id]).toBe(1234.5);
  expect((await read(2)).data[f.id]).toBeNull();
  await db.update(s.records).set({ data: { [f.id]: 45, otra: 'editada' } }).where(eq(s.records.id, items[0].id));
  const undo = (actor: string) => restore.POST(req(actor, 'POST'), ctx({ snapshotId }));
  expect((await undo('viewer')).status).toBe(403);
  if (who !== 'editor') expect((await undo('editor')).status).toBe(403);
  expect((await undo(who)).status).toBe(200);
  expect(await columns()).toMatchObject([{ id: f.id, type: 'text' }]);
  expect((await read()).data).toEqual({ [f.id]: '45%', otra: 'editada' });
  expect((await undo(who)).status).toBe(409);
});

it('no escribe con errores de conversión, revisiones obsoletas ni dependencias', async () => {
  const { t, f, target, run, copies, columns, db, read } = await columnFixture(['12', 'incompatible']);
  expect((await run('externo')).status).toBe(404);
  expect((await run('lectura')).status).toBe(403);
  expect((await run('editor', { targetType: 'inventado' })).status).toBe(400);
  const report = await (await run('editor', { dryRun: true })).json();
  expect(report).toMatchObject({ failed: 1, failures: [{ value: 'incompatible' }] });
  expect((await run('editor')).status).toBe(422);
  expect((await field.PATCH(req('editor', 'PATCH', { type: 'number' }), target)).status).toBe(422);
  expect((await read()).data[f.id]).toBe('12');
  await db.update(s.records).set({ data: { [f.id]: '42' } }).where(eq(s.records.tableId, t.id));
  expect((await run('editor', { revision: report.revision })).status).toBe(409);
  await db.insert(s.fields).values([
    { tableId: t.id, type: 'formula', name: 'Total', options: { formulaExpression: '{Monto} * 2' } },
    { tableId: t.id, type: 'lookup', name: 'Referencia', options: { targetFieldId: f.id } },
    { tableId: t.id, type: 'rollup', name: 'Suma', options: { fieldId: f.id } },
  ]);
  await db.insert(s.views).values({ name: 'Filtrada', tableId: t.id, config: { filters: [{ fieldId: f.name }] } });
  const result = await run('owner');
  expect(result.status).toBe(409);
  expect((await result.json()).dependencies.sort()).toEqual(['Referencia', 'Suma', 'Total', 'Vista «Filtrada»']);
  expect(await copies()).toHaveLength(0);
  expect((await columns()).find(c => c.id === f.id)?.type).toBe('text');
});

it('mantiene 45 como porcentaje, valida nuevas escrituras y evita pisar ediciones al restaurar', async () => {
  const { t, f, target, run, read } = await columnFixture(['45']);
  expect((await run('editor')).status).toBe(200);
  const version = (await read()).version;
  const converted = await field.PATCH(req('editor', 'PATCH', { options: { format: 'percent' } }), target);
  const copy = await converted.json();
  expect(copy).toMatchObject({ id: f.id, type: 'number', options: { format: 'percent' } });
  const item = await read();
  expect(item.data[f.id]).toBe(45);
  expect(item.version).toBe(version);
  const change = (value: number) => row.PATCH(req('editor', 'PATCH', { Monto: value }), ctx({ tableId: t.id, rowId: item.id }));
  expect((await change(101)).status).toBe(400);
  expect((await change(50)).status).toBe(200);
  expect((await restore.POST(req('admin', 'POST'), ctx({ snapshotId: copy.snapshotId }))).status).toBe(409);
  expect((await read()).data[f.id]).toBe(50);
});

it('limita la restauración de un editor a treinta segundos y conserva la copia administrativa', async () => {
  const { db, run } = await columnFixture(['45']);
  const { snapshotId } = await (await run('editor')).json();
  await db.update(s.snapshots).set({ createdAt: new Date(Date.now() - 31000) }).where(eq(s.snapshots.id, snapshotId));
  const undo = (who: string) => restore.POST(req(who, 'POST'), ctx({ snapshotId }));
  expect((await undo('editor')).status).toBe(403);
  expect((await undo('admin')).status).toBe(200);
});

it('revierte datos, tipo y copia si falla el registro de eventos dentro de la transacción', async () => {
  const { run, f, read, copies, columns } = await columnFixture(['42']);
  vi.mocked(triggerTableWebhooks).mockRejectedValueOnce(new Error('fallo simulado'));
  expect((await run('editor')).status).toBe(500);
  expect((await read()).data[f.id]).toBe('42');
  expect(await columns()).toMatchObject([{ id: f.id, type: 'text' }]);
  expect(await copies()).toHaveLength(0);
});

it('sirve en línea solo imágenes permitidas y fuerza descarga para adjuntos antiguos no reconocidos', async () => {
  const db = state.database!.db;
  for (const [filename, content, mime, disposition] of [
    ['imagen.gif', 'GIF89a', 'image/gif', 'inline'],
    ['documento.pdf', '%PDF-1.4', 'application/pdf', 'attachment'],
    ['vector.svg', '<svg/>', 'application/octet-stream', 'attachment'],
    ['falso.jpg', '<html>', 'application/octet-stream', 'attachment'],
  ]) {
    const [file] = await db.insert(s.recordAttachments).values({ ...a.file, id: randomUUID(), filename }).returning();
    vi.mocked(defaultStorage.read).mockResolvedValueOnce(Buffer.from(content));
    const response = await attachment.GET(req('viewer'), ctx({ id: file.id }));
    expect(response.headers.get('content-type')).toBe(mime);
    expect(response.headers.get('content-disposition')?.split(';')[0]).toBe(disposition);
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(response.headers.get('cache-control')).toBe('private, no-store');
  }
});

it('aísla vistas personales incluso de administradores y tokens y protege la compartida original', async () => {
  const tableId = a.t.id;
  const target = ctx({ tableId });
  const config = { v: 1, filters: { op: 'and', conditions: [] }, sorts: [], hiddenFieldIds: ['coste'] };
  const body = { name: 'Mis ventas', scope: 'personal', config };
  const create = await views.POST(req('viewer', 'POST', body), target);
  expect(create.status).toBe(201);
  const mine = await create.json();
  expect(mine).toMatchObject({ scope: 'personal', isDefault: false, editorName: 'viewer' });
  const item = ctx({ tableId, viewId: mine.id });
  const snapshotResponse = await snapshots.POST(req('admin', 'POST', { name: 'Sin personales' }), target);
  expect(snapshotResponse.status).toBe(201);
  const snapshotId = (await snapshotResponse.json()).id;
  const copy = await state.database!.db.query.snapshots.findFirst({ where: eq(s.snapshots.id, snapshotId) });
  expect(copy?.data.views).toBeDefined();
  expect(JSON.stringify(copy!.data.views)).not.toContain(mine.id);
  const change = { name: 'Privada', updatedAt: mine.updatedAt };
  expect((await views.POST(req('escritura', 'POST', body), target)).status).toBe(403);
  for (const actor of ['editor', 'owner', 'superadmin', 'escritura']) {
    const list = await views.GET(req(actor), target);
    expect(await list.text()).not.toContain(mine.id);
    expect((await viewRoute.PATCH(req(actor, 'PATCH', change), item)).status).toBe(404);
    expect((await viewRoute.DELETE(req(actor, 'DELETE'), item)).status).toBe(404);
  }
  expect((await viewRoute.PATCH(req('viewer', 'PATCH', { ...change, isDefault: true }), item)).status).toBe(403);
  expect((await viewRoute.PATCH(req('viewer', 'PATCH', change), item)).status).toBe(200);
  expect((await viewRoute.DELETE(req('viewer', 'DELETE'), item)).status).toBe(204);
});

it('duplica, reordena y protege las versiones y la predeterminada en el servidor', async () => {
  const { POST: duplicate } = await import('@/app/api/database/views/[viewId]/duplicate/route');
  const { PATCH: reorder } = await import('@/app/api/database/views/reorder/route');
  const [t] = await state.database!.db.insert(s.tables).values({ baseId: a.base.id, name: 'Pedidos' }).returning();
  const tableId = t.id;
  const target = ctx({ tableId });
  const config = { v: 1, filters: { op: 'or', conditions: [
    { id: 'a', fieldId: 'Monto', operator: 'greater', value: '20' },
  ] }, sorts: [{ id: 'b', fieldId: 'Monto', direction: 'desc' }], hiddenFieldIds: ['Cliente'],
    fieldOrder: ['Monto', 'Cliente'], fieldWidths: { Monto: 230 }, zebra: true, search: 'abril' };
  const created = await views.POST(req('editor', 'POST', { name: 'Mes', config }), target);
  expect(created.status).toBe(201);
  const first = await created.json();
  expect(first).toMatchObject({ config, scope: 'shared', isDefault: true, editorName: 'editor' });
  const item = ctx({ tableId, viewId: first.id });
  const source = ctx({ viewId: first.id });
  const copy = { tableId, name: 'Copia' };
  expect((await duplicate(req('viewer', 'POST', copy), source)).status).toBe(403);
  const second = await (await duplicate(req('admin', 'POST', copy), source)).json();
  expect(second).toMatchObject({ config, isDefault: false });
  const order = { tableId, ids: [second.id, first.id] };
  expect((await reorder(req('viewer', 'PATCH', order))).status).toBe(403);
  expect((await reorder(req('editor', 'PATCH', { ...order, ids: [first.id, first.id] }))).status).toBe(409);
  expect((await reorder(req('editor', 'PATCH', order))).status).toBe(204);
  const list = async () => (await views.GET(req('viewer'), target)).json();
  expect(await list()).toMatchObject([{ id: second.id }, { id: first.id }]);
  const lock = req('editor', 'PATCH', { isLocked: true });
  lock.headers.set('If-Match', '"' + first.updatedAt + '"');
  const locked = await (await viewRoute.PATCH(lock, item)).json();
  expect(locked.isLocked).toBe(true);
  const patch = (changes: object) => viewRoute.PATCH(req('admin', 'PATCH', changes), item);
  expect((await patch({ name: 'A' })).status).toBe(428);
  expect((await patch({ updatedAt: first.updatedAt, name: 'A' })).status).toBe(409);
  expect((await patch({ updatedAt: locked.updatedAt, name: 'B' })).status).toBe(423);
  expect((await viewRoute.DELETE(req('editor', 'DELETE'), item)).status).toBe(423);
  expect((await patch({ updatedAt: locked.updatedAt, isLocked: false })).status).toBe(200);
  expect((await viewRoute.PATCH(req('editor', 'PATCH', { updatedAt: second.updatedAt, isDefault: true }),
    ctx({ tableId, viewId: second.id }))).status).toBe(200);
  expect(await list()).toMatchObject([{ isDefault: true }, { isDefault: false }]);
  expect((await viewRoute.DELETE(req('editor', 'DELETE'), ctx({ tableId, viewId: second.id }))).status).toBe(204);
  expect(await list()).toMatchObject([{ id: first.id, isDefault: true }]);
});

it('acepta un solo guardado concurrente y conserva las vistas antiguas con configuración inválida', async () => {
  const db = state.database!.db;
  const [table] = await db.insert(s.tables).values({ baseId: a.base.id, name: 'Informe' }).returning();
  const tableId = table.id;
  const [old] = await db.insert(s.views).values({ tableId, name: 'Histórica', config: { filters: 'inválido' } }).returning();
  const list = await views.GET(req('editor'), ctx({ tableId }));
  expect(await list.json()).toMatchObject([{ id: old.id, invalidConfig: true }]);
  const config = { v: 1, filters: { op: 'and', conditions: [] }, sorts: [], hiddenFieldIds: [] };
  const created = await views.POST(req('editor', 'POST', { name: 'Resumen', config }), ctx({ tableId }));
  const { id, updatedAt } = await created.json();
  const item = ctx({ tableId, viewId: id });
  const saves = await Promise.all(['editor', 'admin'].map(actor =>
    viewRoute.PATCH(req(actor, 'PATCH', { config: { ...config, search: actor }, updatedAt }), item)));
  expect(saves.map(r => r.status).sort()).toEqual([200, 409]);
  const saved = await db.query.views.findFirst({ where: eq(s.views.id, id) });
  expect(saved?.config.search).toBe(saves[0].ok ? 'editor' : 'admin');
  expect(saved?.updatedBy).toBe(users.get(saved!.config.search));
  const legacy = { name: 'Reemplazo', config: { filters: [], sorts: [], hiddenFieldIds: [] } };
  expect((await viewRoute.PATCH(req('editor', 'PATCH', legacy), item)).status).toBe(428);
});
