import PublicPage from '@/app/p/[token]/page';
import { renderToStaticMarkup } from 'react-dom/server';
import { GET as download } from '@/app/api/public/attachments/[id]/route';
import { middleware } from '@/middleware';
import { GET } from '@/app/api/public/views/[token]/route';
import { createHash, randomUUID } from 'node:crypto';
import { NextRequest } from 'next/server';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import * as s from '@/db/schema';
import { createTestDb } from '@/lib/auth/__tests__/pglite-db';
import * as manage from '@/app/api/database/views/[viewId]/public/route';

const state = vi.hoisted(() => ({ database: null as Awaited<ReturnType<typeof createTestDb>> | null }));
vi.mock('@/db', async () => ({
  schema: await vi.importActual('@/db/schema'),
  get db() { return state.database!.db; },
}));
const db = () => state.database!.db;
const viewId = randomUUID(), tableId = randomUUID(), other = randomUUID();
const title = randomUUID(), hidden = randomUUID(), amount = randomUUID(), file = randomUUID();
const context = <T>(params: T) => ({ params: Promise.resolve(params) });
const apiKey = randomUUID(), readKey = randomUUID(), foreignKey = randomUUID(), limitedKey = randomUUID();
function request(method: 'POST' | 'GET' | 'DELETE', body?: unknown, who = 'editor', id = viewId) {
  const keys: Record<string, string> = { api: apiKey, lectura: readKey, ajeno: foreignKey, limitado: limitedKey };
  return manage[method](new NextRequest('https://app.test/api/database/views/' + id + '/public', {
    method, body: JSON.stringify(body), headers: who in keys ? { authorization: 'Bearer ' + keys[who] }
      : { cookie: 'fluxtable_session=' + who },
  }), context({ viewId: id }));
}
async function publish(body = {}) {
  const result = await request('POST', body);
  expect(result.status).toBe(201);
  return result.json();
}

beforeAll(async () => {
  vi.stubEnv('FLUXTABLE_PUBLIC_ORIGIN', 'https://app.test');
  vi.stubEnv('FLUXTABLE_PUBLIC_ATTACHMENTS_ORIGIN', 'https://archivos.test');
  state.database = await createTestDb();
  const [ws] = await db().insert(s.workspaces).values({ slug: 'uno', name: 'Uno' }).returning();
  const [base] = await db().insert(s.bases).values({ workspaceId: ws.id, name: 'Base' }).returning();
  await db().insert(s.tables).values({ baseId: base.id, id: tableId, name: 'Prueba' });
  await db().insert(s.fields).values([
    { tableId, id: title, name: 'Cliente', type: 'text', order: 1 },
    { tableId, id: hidden, name: 'Privado', type: 'text' },
    { tableId, id: amount, name: 'Avance', type: 'number', options: { format: 'percent' }, order: 2 },
    { tableId, name: 'Interno', type: 'text', options: { sensitive: true } },
    { tableId, id: file, name: 'Archivo', type: 'attachment', order: 3 },
  ]);
  await db().insert(s.views).values([
    { tableId, id: viewId, name: 'Ventas', config: {
      filters: [{ id: 'uno', fieldId: 'Privado', operator: 'equal', value: 'confidencial' }],
      hiddenFieldIds: ['Privado'], sorts: [{ id: 'orden', fieldId: amount, direction: 'desc' }],
    } },
    { tableId, id: other, name: 'Otra' },
  ]);
  for (const role of ['owner', 'admin', 'editor', 'viewer', 'externo', 'shared', 'superadmin'] as const) {
    const [user] = await db().insert(s.users).values({ email: role + '@example.test',
      role: role === 'superadmin' || role === 'shared' ? role : 'member' }).returning();
    await db().insert(s.sessions).values({ userId: user.id, sessionToken: role, expiresAt: new Date(Date.now() + 600000) });
    if (role !== 'externo' && role !== 'shared' && role !== 'superadmin') {
      await db().insert(s.workspaceMembers).values({ userId: user.id, workspaceId: ws.id, role });
    }
  }
  const [outside] = await db().insert(s.workspaces).values({ slug: 'dos', name: 'Dos' }).returning();
  const token = (name: string, key: string, workspaceId: string, permissions: Record<string, unknown>) => ({
    name, workspaceId, prefix: key.slice(0, 8), permissions, tokenHash: createHash('sha256').update(key).digest('hex') });
  await db().insert(s.apiTokens).values([
    token('API', apiKey, ws.id, { mode: 'read_write', tables: 'all' }),
    token('Lectura', readKey, ws.id, { mode: 'read', tables: 'all' }),
    token('Ajeno', foreignKey, outside.id, { mode: 'read_write', tables: 'all' }),
    token('Limitado', limitedKey, ws.id, { mode: 'read_write', tables: [randomUUID()] }),
  ]);
}, 30000);
afterAll(async () => { vi.unstubAllEnvs(); await state.database?.client.close(); });

it.each(['owner', 'admin', 'editor'])('%s crea, lista, rota y revoca sin recuperar el token', async role => {
  const res = await request('POST', { expiresInDays: 7, hiddenFieldIds: [amount] }, role);
  expect(res.status).toBe(201);
  const { link, url } = await res.json();
  expect(link.settings.fieldIds).toEqual([title, file]);
  expect(Date.parse(link.expiresAt) - Date.now()).toBeGreaterThan(6 * 86400000);
  const [stored] = await db().select().from(s.publicLinks).where(eq(s.publicLinks.id, link.id));
  expect(stored.tokenHash).toBe(createHash('sha256').update(url.slice(3)).digest('hex'));
  const listing = await (await request('GET', undefined, role)).json();
  expect(listing.links).toContainEqual(link);
  expect(JSON.stringify(listing)).not.toContain(url.slice(3));
  expect(JSON.stringify(listing)).not.toContain(stored.tokenHash);
  const target = { linkId: link.id };
  expect((await request('DELETE', target, role, other)).status).toBe(404);
  expect((await (await request('POST', target, role)).json()).url).not.toBe(url);
  expect((await request('DELETE', target, role)).status).toBe(204);
  expect((await request('POST', target, role)).status).toBe(404);
});

it.each([['viewer', 403], ['externo', 404], ['shared', 403], ['lectura', 403], ['ajeno', 403], ['limitado', 403], ['superadmin', 404], ['nadie', 401]] as const)(
  'deniega la gestión a %s', async (role, status) => {
    for (const method of ['GET', 'POST', 'DELETE'] as const) {
      expect((await request(method, method === 'GET' ? undefined : {}, role)).status).toBe(status);
    }
  });

it('un token con escritura crea, lista, rota y revoca; ve la URL solo al crearla y queda auditado', async () => {
  const res = await request('POST', { expiresInDays: 30 }, 'api');
  expect(res.status).toBe(201);
  const { link, url } = await res.json();
  const [stored] = await db().select().from(s.publicLinks).where(eq(s.publicLinks.id, link.id));
  expect(stored.tokenHash).toBe(createHash('sha256').update(url.slice(3)).digest('hex'));
  expect(stored.createdBy).toBeNull();
  const listing = await (await request('GET', undefined, 'api')).text();
  expect(listing).not.toContain(url.slice(3));
  expect(listing).not.toContain(stored.tokenHash);
  const { url: rotated } = await (await request('POST', { linkId: link.id }, 'api')).json();
  expect(rotated).not.toBe(url);
  expect((await request('DELETE', { linkId: link.id }, 'api')).status).toBe(204);
  const logs = await db().select().from(s.auditLogs).where(eq(s.auditLogs.recordId, link.id));
  expect(logs.map(l => l.action).sort()).toEqual(['create', 'delete', 'update']);
  expect(logs.every(l => l.actorType === 'api_token' && l.tableId === tableId)).toBe(true);
  expect(JSON.stringify(logs)).not.toContain(url.slice(3));
  expect(JSON.stringify(logs)).not.toContain(stored.tokenHash);
});

it('un token no gestiona enlaces de una vista de otro workspace ni ve los de otros', async () => {
  const { link } = await publish();
  expect((await request('DELETE', { linkId: link.id }, 'ajeno')).status).toBe(403);
  expect((await request('GET', undefined, 'ajeno')).status).toBe(403);
});

it('audita al usuario con sesión que crea y revoca', async () => {
  const { link } = await publish({}, );
  await request('DELETE', { linkId: link.id });
  const logs = await db().select().from(s.auditLogs).where(eq(s.auditLogs.recordId, link.id));
  expect(logs.map(l => l.actorType)).toEqual(['user', 'user']);
  expect(logs[0].actorEmail).toBe('editor@example.test');
});

it('rechaza opciones inválidas y proyecciones vacías', async () => {
  for (const body of [{ expiresInDays: 1 }, { fieldIds: [hidden] }, { allowExport: 'sí' }, { token: 'x' }]) {
    expect((await request('POST', body)).status).toBe(400);
  }
});

const rowId = randomUUID();
function read(url: string, search = '') {
  const token = url.slice(3);
  return GET(new NextRequest('https://app.test/api/public/views/' + token + search), context({ token }));
}

it('aplica filtros v0, orden, porcentaje y la misma proyección en JSON, búsqueda y CSV', async () => {
  const { url, link } = await publish({ allowAttachments: false });
  const [extra] = await db().insert(s.fields).values({ tableId, name: 'Nueva', type: 'text' }).returning();
  await db().insert(s.records).values([
    { tableId, data: { [title]: 'Fuera', [amount]: 100 } },
    { tableId, data: { [title]: '=1+1', [amount]: 3, [hidden]: 'confidencial' } },
    { tableId, deletedAt: new Date(), data: { [title]: 'Borrada', [hidden]: 'confidencial' } },
    { tableId, id: rowId, content: 'Privado', data: { [title]: 'María', [amount]: 45,
      [hidden]: 'confidencial', [extra.id]: 'Secreto' } },
  ]);
  const response = await read(url);
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toContain('no-store');
  expect(response.headers.get('x-robots-tag')).toBe('noindex, nofollow');
  expect(response.headers.get('referrer-policy')).toBe('no-referrer');
  expect(await response.json()).toEqual({
    name: 'Ventas', columns: ['Cliente', 'Avance'], rows: [['María', '45 %'], ['=1+1', '3 %']],
    allowExport: true, showSearch: true, truncated: false,
  });
  expect((await (await read(url, '?q=confidencial')).json()).rows).toEqual([]);
  expect((await (await read(url, '?q=Mar')).json()).rows).toEqual([['María', '45 %']]);
  expect(await (await read(url, '?format=csv')).text()).toBe('"Cliente";"Avance"\r\n"María";"45 %"\r\n"\'=1+1";"3 %"\r\n');
  expect(await (await read(url, '?format=csv&q=secreto')).text()).toBe('"Cliente";"Avance"\r\n');
  const [stored] = await db().select().from(s.publicLinks).where(eq(s.publicLinks.id, link.id));
  expect(stored).toMatchObject({ hits: 5, csvDownloads: 2 });
});

it('cierra el acceso al rotar, revocar o expirar y respeta interruptores y límite por enlace', async () => {
  const { url, link } = await publish({ showSearch: false, allowExport: false });
  expect((await read(url, '?format=csv')).status).toBe(404);
  expect((await read(url, '?q=Mar')).status).toBe(400);
  const rotated = await (await request('POST', { linkId: link.id })).json();
  expect((await read(url)).status).toBe(404);
  expect((await read(rotated.url)).status).toBe(200);
  await db().update(s.publicLinks).set({ windowHits: 120 }).where(eq(s.publicLinks.id, link.id));
  expect((await read(rotated.url)).status).toBe(429);
  const fresh = await publish();
  expect((await read(fresh.url)).status).toBe(200);
  await request('DELETE', { linkId: link.id });
  expect((await read(rotated.url)).status).toBe(404);
  await db().update(s.publicLinks).set({ expiresAt: new Date(0) }).where(eq(s.publicLinks.id, fresh.link.id));
  expect((await read(fresh.url)).status).toBe(404);
  expect((await read('/p/x')).status).toBe(404);
});

it('rechaza escrituras aun con sesión y solo abre las rutas públicas previstas', async () => {
  for (const prefix of ['/p/', '/api/public/views/', '/api/public/attachments/']) {
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'HEAD']) {
      const res = await middleware(new NextRequest('https://app.test' + prefix + 'x', {
        method, headers: { cookie: 'fluxtable_session=editor' },
      }));
      expect(res.status).toBe(401);
    }
  }
  expect((await middleware(new NextRequest('https://app.test/api/public/otra/x'))).status).toBe(404);
  expect((await middleware(new NextRequest('https://app.test/api/database/views/x/public'))).status).toBe(401);
});

vi.mock('@/lib/storage', () => ({ defaultStorage: { read: async () => Buffer.from('<svg onload="alert(1)"/>') } }));

it('liga el adjunto a dominio, enlace, fila y campo vigentes y nunca sirve SVG inline', async () => {
  const id = randomUUID();
  const recordId = randomUUID();
  await db().insert(s.records).values({ tableId, id: recordId, data: { [hidden]: 'confidencial', [title]: 'Archivo público' } });
  await db().insert(s.recordAttachments).values({
    id, recordId, fieldId: file, filename: 'prueba.svg', safeFilename: 'interno.svg', storagePath: 'ruta-privada',
    mimeType: 'image/png', isImage: true, fileSize: 30,
  });
  const { url, link } = await publish({ fieldIds: [title, file] });
  vi.stubEnv('FLUXTABLE_PUBLIC_ATTACHMENTS_ORIGIN', 'https://app.test');
  expect((await request('POST', { fieldIds: [file] })).status).toBe(400);
  expect(await (await read(url)).text()).not.toContain('prueba.svg');
  vi.stubEnv('FLUXTABLE_PUBLIC_ATTACHMENTS_ORIGIN', 'https://archivos.test');
  const data = await (await read(url, '?q=prueba.svg')).json();
  expect(data.rows).toEqual([['Archivo público', [{ name: 'prueba.svg', url: expect.any(String) }]]]);
  const signed = data.rows[0][1][0].url;
  expect(signed).toMatch(/^https:\/\/archivos.test\/api\/public\/attachments\//);
  expect(signed).not.toContain(url.slice(3));
  expect(JSON.stringify(data)).not.toContain('ruta-privada');
  const get = (path = signed) => download(new NextRequest(path), context({ id }));
  const ok = await get();
  expect(ok.status).toBe(200);
  expect(ok.headers.get('content-disposition')).toMatch(/^attachment/);
  expect(ok.headers.get('content-type')).toBe('application/octet-stream');
  expect(ok.headers.get('cache-control')).toContain('no-store');
  expect((await get(signed.replace('archivos.test', 'app.test'))).status).toBe(404);
  expect((await get(signed + '0')).status).toBe(404);
  const clock = Date.now();
  vi.spyOn(Date, 'now').mockReturnValue(clock + 601000);
  try { expect((await get()).status).toBe(404); } finally { vi.restoreAllMocks(); }
  await db().update(s.records).set({ data: {} }).where(eq(s.records.id, recordId));
  expect((await get()).status).toBe(404);
  await db().update(s.records).set({ data: { [hidden]: 'confidencial' } }).where(eq(s.records.id, recordId));
  const [view] = await db().select().from(s.views).where(eq(s.views.id, viewId));
  await db().update(s.views).set({ config: { ...view.config, hiddenFieldIds: [file, hidden] } }).where(eq(s.views.id, viewId));
  expect((await get()).status).toBe(404);
  await db().update(s.views).set({ config: view.config }).where(eq(s.views.id, viewId));
  const denied = await publish({ allowAttachments: false });
  expect(await (await read(denied.url)).text()).not.toContain('prueba.svg');
  expect((await get(signed.replace(link.id, denied.link.id))).status).toBe(404);
  const rotated = await (await request('POST', { linkId: link.id })).json();
  expect((await get()).status).toBe(404);
  const current = (await (await read(rotated.url, '?q=prueba.svg')).json()).rows[0][1][0].url;
  expect((await get(current)).status).toBe(200);
  await request('DELETE', { linkId: link.id });
  expect((await get(current)).status).toBe(404);
  const [stored] = await db().select().from(s.publicLinks).where(eq(s.publicLinks.id, link.id));
  expect(stored.attachmentDownloads).toBe(2);
});

it('resuelve relaciones, lookup y rollup por lote y solo muestra los resultados visibles', async () => {
  const [parent] = await db().select().from(s.tables).where(eq(s.tables.id, tableId));
  const relation = randomUUID(), targetTable = randomUUID(), target = randomUUID();
  const lookup = randomUUID(), rollup = randomUUID(), formula = randomUUID();
  const options = { relationFieldId: relation, targetFieldId: target };
  await db().insert(s.tables).values({ id: targetTable, baseId: parent.baseId, name: 'Artículos', primaryFieldId: target });
  await db().insert(s.fields).values([
    { tableId: targetTable, id: target, name: 'Precio', type: 'number' },
    { tableId, id: relation, name: 'Artículos', type: 'relation', order: 4 },
    { tableId, id: lookup, name: 'Precios', type: 'lookup', options, order: 5 },
    { tableId, id: rollup, name: 'Total', type: 'rollup', options, order: 6 },
    { tableId, id: formula, name: 'Doble', type: 'formula', options: { formulaExpression: '{Total} * 2' }, order: 7 },
  ]);
  const [source] = await db().insert(s.records).values({
    tableId, data: { [hidden]: 'confidencial', [title]: 'Pedido', [relation]: [{ id: target, value: 'Falso' }] },
  }).returning();
  for (const price of [5, 10, 15]) {
    const [row] = await db().insert(s.records).values({
      tableId: targetTable, data: { [target]: price, nota: 'Privado' }, deletedAt: price === 15 ? new Date() : null,
    }).returning();
    await db().insert(s.recordRelations).values({
      fieldId: relation, sourceRecordId: source.id, targetRecordId: row.id, order: price,
    });
  }
  const { url } = await publish({ fieldIds: [title, relation, lookup, rollup, formula] });
  expect((await (await read(url, '?q=Pedido')).json()).rows).toEqual([['Pedido', '5, 10', '5, 10', '15', '30']]);
});

it('acota la proyección y el CSV de una vista v1 a 5.000 filas', async () => {
  const table = randomUUID(), view = randomUUID(), column = randomUUID();
  const [parent] = await db().select().from(s.tables).where(eq(s.tables.id, tableId));
  await db().insert(s.tables).values({ id: table, baseId: parent.baseId, name: 'Volumen' });
  await db().insert(s.fields).values({ tableId: table, id: column, name: 'Nº', type: 'number' });
  await db().insert(s.views).values({ tableId: table, id: view, name: 'Volumen',
    config: { v: 1, filters: { op: 'or', conditions: [] }, sorts: [], hiddenFieldIds: [] } });
  await state.database!.client.query(`INSERT INTO records (table_id, "order", data)
    SELECT $1::uuid, n, jsonb_build_object($2::text, n) FROM generate_series(1, 5001) n`, [table, column]);
  const { url } = await (await request('POST', {}, 'editor', view)).json();
  const start = performance.now();
  const json = await (await read(url)).json();
  const elapsed = Math.round(performance.now() - start);
  console.info('Lectura pública de 5.000 filas en PGlite (ms)', elapsed);
  expect(json.truncated).toBe(true);
  expect(json.rows).toHaveLength(5000);
  const csv = await read(url, '?format=csv');
  expect(csv.headers.get('x-results-truncated')).toBe('true');
  expect((await csv.text()).trim().split('\r\n')).toHaveLength(5001);
});

it('no abre una vista eliminada ni amplía la lectura por filtros huérfanos o configuraciones dañadas', async () => {
  const id = randomUUID();
  await db().insert(s.views).values({ id, tableId, name: 'Control' });
  const { url } = await (await request('POST', { fieldIds: [title] }, 'editor', id)).json();
  expect((await read(url)).status).toBe(200);
  for (const config of [{ v: 99 }, { filters: [{ id: 'uno', fieldId: randomUUID(), operator: 'empty', value: '' }],
    sorts: [], hiddenFieldIds: [] }, { filters: [], sorts: [], hiddenFieldIds: [title] }]) {
    await db().update(s.views).set({ config }).where(eq(s.views.id, id));
    expect((await read(url)).status).toBe(404);
    expect((await read(url, '?format=csv')).status).toBe(404);
  }
  await db().delete(s.views).where(eq(s.views.id, id));
  expect((await read(url)).status).toBe(404);
});

it('renderiza la proyección en tabla y tarjetas sin controles privados y escapa el contenido', async () => {
  const marker = '<script>prueba()</script>';
  await db().insert(s.records).values({ tableId, data: { [title]: marker, [hidden]: 'confidencial' } });
  const { url } = await publish({ fieldIds: [title], allowExport: false, showSearch: false });
  const page = await PublicPage({ params: Promise.resolve({ token: url.slice(3) }), searchParams: Promise.resolve({}) });
  const html = renderToStaticMarkup(page);
  expect(html).toContain('Esta vista es pública');
  expect(html).toContain('<table');
  expect(html).toContain('<dl');
  expect(html).toContain('&lt;script&gt;');
  for (const omitted of [marker, 'confidencial', hidden, 'Descargar CSV', '<form', '/api/database/']) {
    expect(html).not.toContain(omitted);
  }
});
