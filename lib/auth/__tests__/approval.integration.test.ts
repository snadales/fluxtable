import { createHash } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { eq } from 'drizzle-orm';
import * as schema from '@/db/schema';
import { createTestDb } from '@/lib/auth/__tests__/pglite-db';
import { PATCH as patchRow } from '@/app/api/database/rows/table/[tableId]/[rowId]/route';
import { PATCH as patchBatch, POST as createBatch } from '@/app/api/database/rows/table/[tableId]/batch/route';
import { GET as listRows, POST as createRow } from '@/app/api/database/rows/table/[tableId]/route';
import { POST as restoreTrash } from '@/app/api/v1/trash/[id]/restore/route';
import { GET as getRow } from '@/app/api/database/rows/table/[tableId]/[rowId]/route';
import { GET as getDecisions } from '@/app/api/database/rows/table/[tableId]/[rowId]/decisions/route';
import { PATCH as patchField } from '@/app/api/database/fields/[fieldId]/route';
import { middleware } from '@/middleware';

const state = vi.hoisted(() => ({ db: null as any }));
vi.mock('@/db', async () => ({ db: new Proxy({}, {
  get: (_, key) => {
    const value = state.db[key];
    return typeof value === 'function' ? value.bind(state.db) : value;
  },
}), schema: await vi.importActual('@/db/schema') }));
vi.mock('@/lib/webhook-dispatcher', () => ({ triggerTableWebhooks: vi.fn() }));

let testDb: Awaited<ReturnType<typeof createTestDb>>;
let tableId: string;
let rowId: string;
let decisionId: string;
let textId: string;
let userId: string;
const apiKey = 'synthetic-api-token';
const roKey = 'synthetic-read-only-token';

function request(method: string, suffix: string, headers: Record<string, string>, body?: unknown) {
  return new NextRequest(`http://localhost/api/database/rows/table/${tableId}${suffix}?user_field_names=true`, {
    method, headers: { 'content-type': 'application/json', ...headers },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}
const visto = { textos_vistos: { texto_final: 'Borrador sintético' } };
const rowContext = () => ({ params: Promise.resolve({ tableId, rowId }) });
const batchContext = () => ({ params: Promise.resolve({ tableId }) });

beforeAll(async () => {
  testDb = await createTestDb();
  state.db = testDb.db;
  const db = testDb.db;
  const [workspace] = await db.insert(schema.workspaces).values({ name: 'Pruebas', slug: 'pruebas' }).returning();
  const [base] = await db.insert(schema.bases).values({ name: 'Base sintética', workspaceId: workspace.id }).returning();
  const [table] = await db.insert(schema.tables).values({ name: 'Conversaciones', baseId: base.id }).returning();
  tableId = table.id;
  const [decision, text] = await db.insert(schema.fields).values([
    { tableId, name: 'decision', type: 'select', protegido: { actor: 'user', valores: ['Aprobar', 'Omitir', 'Rehacer'] },
      options: { options: [
        { id: 'opt_pendiente', value: 'Pendiente' }, { id: 'opt_aprobar', value: 'Aprobar' },
        { id: 'opt_omitir', value: 'Omitir' }, { id: 'opt_rehacer', value: 'Rehacer' },
      ] } },
    { tableId, name: 'texto_final', type: 'text' },
  ]).returning();
  decisionId = decision.id;
  textId = text.id;
  const [user] = await db.insert(schema.users).values({
    name: 'Cuenta de prueba', email: 'control@example.test', role: 'superadmin',
  }).returning();
  userId = user.id;
  await db.insert(schema.sessions).values({
    sessionToken: 'sesion-valida', userId, expiresAt: new Date(Date.now() + 60_000),
  });
  await db.insert(schema.apiTokens).values([apiKey, roKey, 'synthetic-expired-token'].map((key, index) => ({
    workspaceId: workspace.id, name: key, tokenHash: createHash('sha256').update(key).digest('hex'),
    prefix: key.slice(0, 8), permissions: { tables: [tableId], mode: index === 1 ? 'read' : 'read_write' },
    expiresAt: index === 2 ? new Date(0) : null,
  })));
}, 20_000);

beforeEach(async () => {
  await testDb.db.delete(schema.auditLogs);
  await testDb.db.delete(schema.records);
  const [row] = await testDb.db.insert(schema.records).values({
    tableId, data: { [decisionId]: 'Pendiente', [textId]: 'Borrador sintético' },
  }).returning();
  rowId = row.id;
});

afterAll(async () => { await testDb?.client.close(); });
const readRow = () => testDb.db.query.records.findFirst({ where: eq(schema.records.id, rowId) });

describe('aprobación protegida de FluxTable', () => {
  it.each([
    ['token', { authorization: `Token ${apiKey}` }],
    ['sesión falsa', { cookie: 'fluxtable_session=sesion-inexistente' }],
    ['token junto a sesión válida', { authorization: `Token ${apiKey}`, cookie: 'fluxtable_session=sesion-valida' }],
  ] as const)('rechaza %s al aprobar en fila y lote', async (_, headers) => {
    const single = request('PATCH', `/${rowId}`, headers, { decision: 'Aprobar' });
    const batch = request('PATCH', '/batch', headers, { items: [{ id: rowId, decision: 'opt_aprobar' }] });
    expect((await patchRow(single, rowContext())).status).toBe(403);
    expect((await patchBatch(batch, batchContext())).status).toBe(403);
    expect((await readRow())?.data[decisionId]).toBe('Pendiente');
    expect(await testDb.db.query.auditLogs.findMany()).toEqual([]);
  });

  it.each(['Aprobar', 'Omitir', 'Rehacer'])('rechaza al token escribir %s (por etiqueta o id) en fila y lote', async (label) => {
    const auth = { authorization: `Token ${apiKey}` };
    const id = `opt_${label.toLowerCase()}`;
    for (const value of [label, id]) {
      expect((await patchRow(request('PATCH', `/${rowId}`, auth, { decision: value }), rowContext())).status).toBe(403);
      const batch = request('PATCH', '/batch', auth, { items: [{ id: rowId, decision: value }] });
      expect((await patchBatch(batch, batchContext())).status).toBe(403);
      expect((await createRow(request('POST', '', auth, { decision: value }), batchContext())).status).toBe(403);
    }
    expect((await readRow())?.data[decisionId]).toBe('Pendiente');
    expect(await testDb.db.query.auditLogs.findMany()).toEqual([]);
  });

  it('permite al token escribir Pendiente en fila y lote, auditado como token', async () => {
    const auth = { authorization: `Token ${apiKey}` };
    expect((await patchRow(request('PATCH', `/${rowId}`, auth, { decision: 'Pendiente' }), rowContext())).status).toBe(200);
    const batch = request('PATCH', '/batch', auth, { items: [{ id: rowId, decision: 'opt_pendiente' }] });
    expect((await patchBatch(batch, batchContext())).status).toBe(200);
    const logs = await testDb.db.query.auditLogs.findMany();
    expect(logs.length).toBeGreaterThan(0);
    expect(logs.every((log) => log.actorType !== 'user' && log.actorId !== userId)).toBe(true);
  });

  it.each(['opt_aprobar', 'opt_omitir', 'opt_rehacer'])('permite a la sesión humana escribir %s y audita al usuario', async (id) => {
    const human = { cookie: 'fluxtable_session=sesion-valida' };
    expect((await patchRow(request('PATCH', `/${rowId}`, human, { decision: id, ...visto }), rowContext())).status).toBe(200);
    expect((await readRow())?.data[decisionId]).toBe(id);
    const batch = request('PATCH', '/batch', human, { items: [{ id: rowId, decision: id, ...visto }] });
    expect((await patchBatch(batch, batchContext())).status).toBe(200);
    const logs = await testDb.db.query.auditLogs.findMany();
    expect(logs.length).toBeGreaterThan(0);
    expect(logs.every((log) => log.actorType === 'user' && log.actorId === userId)).toBe(true);
  });

  it.each(['opt_omitir', 'opt_rehacer'])('vuelve a Pendiente si un token edita el texto tras %s', async (id) => {
    await testDb.db.update(schema.records).set({ data: { [decisionId]: id, [textId]: 'Borrador sintético' } })
      .where(eq(schema.records.id, rowId));
    const write = request('PATCH', `/${rowId}`, { authorization: `Token ${apiKey}` }, { texto_final: 'Cambio' });
    expect((await patchRow(write, rowContext())).status).toBe(200);
    expect((await readRow())?.data).toMatchObject({ [decisionId]: 'Pendiente', [textId]: 'Cambio' });
  });

  it.each(['opt_aprobar', 'opt_omitir', 'opt_rehacer'])('vuelve a Pendiente si la sesión humana edita el texto tras %s', async (id) => {
    const human = { cookie: 'fluxtable_session=sesion-valida' };
    const approve = () => testDb.db.update(schema.records)
      .set({ data: { [decisionId]: id, [textId]: 'Borrador sintético' } }).where(eq(schema.records.id, rowId));

    await approve();
    expect((await patchRow(request('PATCH', `/${rowId}`, human, { texto_final: 'Cambio' }), rowContext())).status).toBe(200);
    expect((await readRow())?.data).toMatchObject({ [decisionId]: 'Pendiente', [textId]: 'Cambio' });

    await approve();
    const batch = request('PATCH', '/batch', human, { items: [{ id: rowId, texto_final: 'Cambio en lote' }] });
    expect((await patchBatch(batch, batchContext())).status).toBe(200);
    expect((await readRow())?.data).toMatchObject({ [decisionId]: 'Pendiente', [textId]: 'Cambio en lote' });
  });

  it('conserva la decisión humana si el texto no cambia o se decide en la misma escritura', async () => {
    const human = { cookie: 'fluxtable_session=sesion-valida' };
    await testDb.db.update(schema.records).set({ data: { [decisionId]: 'opt_aprobar', [textId]: 'Borrador sintético' } })
      .where(eq(schema.records.id, rowId));
    const same = request('PATCH', `/${rowId}`, human, { texto_final: 'Borrador sintético' });
    expect((await patchRow(same, rowContext())).status).toBe(200);
    expect((await readRow())?.data[decisionId]).toBe('opt_aprobar');
    const both = request('PATCH', `/${rowId}`, human, { texto_final: 'Texto revisado', decision: 'opt_aprobar' });
    expect((await patchRow(both, rowContext())).status).toBe(200);
    expect((await readRow())?.data).toMatchObject({ [decisionId]: 'opt_aprobar', [textId]: 'Texto revisado' });
  });

  it('devuelve 403 desde el middleware para sesión inválida en fila y lote', async () => {
    const cookie = { cookie: 'fluxtable_session=sesion-inexistente' };
    expect((await middleware(request('PATCH', `/${rowId}`, cookie, { decision: 'Aprobar' }))).status).toBe(403);
    expect((await middleware(request('PATCH', '/batch', cookie, { items: [{ id: rowId, decision: 'Aprobar' }] }))).status).toBe(403);
  });

  it('rechaza si el token intenta crear una fila aprobada', async () => {
    const auth = { authorization: `Token ${apiKey}` };
    expect((await createRow(request('POST', '', auth, { decision: 'Aprobar' }), batchContext())).status).toBe(403);
    expect((await createBatch(request('POST', '/batch', auth, { items: [{ decision: 'Aprobar' }] }), batchContext())).status).toBe(403);
  });

  it('aplica vencimiento y privilegio de solo lectura', async () => {
    const expired = { authorization: 'Token synthetic-expired-token' };
    expect((await listRows(request('GET', '', expired), batchContext())).status).toBe(401);
    const readOnly = { authorization: `Token ${roKey}` };
    expect((await listRows(request('GET', '', readOnly), batchContext())).status).toBe(200);
    const write = request('PATCH', `/${rowId}`, readOnly, { texto_final: 'Cambio' });
    expect((await patchRow(write, rowContext())).status).toBe(403);
  });

  it('audita el usuario verificado e invalida si un token edita el texto', async () => {
    const approved = request('PATCH', '/batch', {
      cookie: 'fluxtable_session=sesion-valida', 'x-agent-client': 'n8n',
    }, { items: [{ id: rowId, decision: 'opt_aprobar', ...visto }] });
    expect((await patchBatch(approved, batchContext())).status).toBe(200);
    const [audit] = await testDb.db.query.auditLogs.findMany();
    expect(audit).toMatchObject({ actorType: 'user', actorId: userId });
    const write = request('PATCH', `/${rowId}`, { authorization: `Token ${apiKey}` }, { texto_final: 'Cambio' });
    expect((await patchRow(write, rowContext())).status).toBe(200);
    expect((await readRow())?.data).toMatchObject({ [decisionId]: 'Pendiente', [textId]: 'Cambio' });
  });

  it('rechaza todo el lote cuando una de las filas no puede aprobarse', async () => {
    const batch = request('PATCH', '/batch', { authorization: `Token ${apiKey}` }, {
      items: [{ id: rowId, texto_final: 'Cambio permitido' }, { id: rowId, decision: 'Aprobar' }],
    });
    expect((await patchBatch(batch, batchContext())).status).toBe(403);
    expect((await readRow())?.data[textId]).toBe('Borrador sintético');
  });
});

it('lista con filtro de servidor, orden y navegación por páginas', async () => {
  await testDb.db.insert(schema.records).values([
    { tableId, data: { [decisionId]: 'Pendiente', [textId]: 'Alfa' } },
    { tableId, data: { [decisionId]: 'Pendiente', [textId]: 'Zeta' } },
    { tableId, data: { [decisionId]: 'Omitir', [textId]: 'Excluido' } },
  ]);
  const url = new URL(request('GET', '', {}).url);
  url.searchParams.set('filter', JSON.stringify([{ field: 'decision', op: 'eq', value: 'Pendiente' }]));
  url.searchParams.set('order_by', '-texto_final');
  url.searchParams.set('size', '1');
  const headers = { authorization: `Token ${roKey}` };
  const first = await listRows(new NextRequest(url, { headers }), batchContext());
  expect(first.status).toBe(200);
  const data = await first.json();
  expect(data).toMatchObject({ count: 3, previous: null, results: [{ texto_final: 'Zeta' }] });
  const next = await listRows(new NextRequest(data.next, { headers }), batchContext());
  expect(await next.json()).toMatchObject({ count: 3, results: [{ texto_final: 'Borrador sintético' }] });
});

it('restaura filas con Omitir o Rehacer como Pendiente', async () => {
  for (const id of ['opt_omitir', 'opt_rehacer']) {
    await testDb.db.update(schema.records).set({ data: { [decisionId]: id }, deletedAt: new Date() })
      .where(eq(schema.records.id, rowId));
    const human = new NextRequest(`http://localhost/api/v1/trash/${rowId}/restore`,
      { method: 'POST', headers: { cookie: 'fluxtable_session=sesion-valida' } });
    expect((await restoreTrash(human, { params: Promise.resolve({ id: rowId }) })).status).toBe(200);
    expect((await readRow())?.data[decisionId]).toBe('Pendiente');
  }
});

it('restaura una fila antes aprobada con la decisión Pendiente', async () => {
  await testDb.db.update(schema.records).set({
    data: { [decisionId]: 'opt_aprobar', [textId]: 'Borrador sintético' }, deletedAt: new Date(),
  }).where(eq(schema.records.id, rowId));
  const url = `http://localhost/api/v1/trash/${rowId}/restore`;
  const route = { params: Promise.resolve({ id: rowId }) };
  const apiRequest = new NextRequest(url, { method: 'POST', headers: { authorization: `Token ${apiKey}` } });
  expect((await restoreTrash(apiRequest, route)).status).toBe(403);
  const human = new NextRequest(url, { method: 'POST', headers: { cookie: 'fluxtable_session=sesion-valida' } });
  expect((await restoreTrash(human, route)).status).toBe(200);
  const row = await readRow();
  expect(row?.deletedAt).toBeNull();
  expect(row?.data[decisionId]).toBe('Pendiente');
  expect(await testDb.db.query.auditLogs.findFirst()).toMatchObject({ actorId: userId, action: 'restore' });
});

describe('la decisión queda atada al texto visto', () => {
  const human = { cookie: 'fluxtable_session=sesion-valida' };
  const tokenEdits = async () => expect((await patchRow(
    request('PATCH', `/${rowId}`, { authorization: `Token ${apiKey}` }, { texto_final: 'Cambiado por el token' }),
    rowContext())).status).toBe(200);

  it.each([
    ['el texto cambió tras cargar la fila', visto],
    ['no informa el texto visto', {}],
    ['textos_vistos no trae el campo', { textos_vistos: {} }],
  ])('rechaza con 409 en fila y lote si %s', async (_, seen) => {
    await tokenEdits();
    await testDb.db.delete(schema.auditLogs);
    const single = await patchRow(request('PATCH', `/${rowId}`, human, { decision: 'opt_aprobar', ...seen }), rowContext());
    const batch = await patchBatch(request('PATCH', '/batch', human,
      { items: [{ id: rowId, decision: 'Aprobar', ...seen }] }), batchContext());
    for (const res of [single, batch]) {
      expect(res.status).toBe(409);
      expect(await res.json()).toMatchObject({ error: 'SEEN_TEXT_MISMATCH' });
    }
    expect((await readRow())?.data[decisionId]).toBe('Pendiente');
    expect(await testDb.db.query.auditLogs.findMany()).toEqual([]);
  });

  it('acepta al volver a decidir con el texto vigente y no guarda textos_vistos', async () => {
    await tokenEdits();
    const body = { decision: 'opt_aprobar', textos_vistos: { texto_final: 'Cambiado por el token' } };
    expect((await patchRow(request('PATCH', `/${rowId}`, human, body), rowContext())).status).toBe(200);
    expect((await readRow())?.data).toEqual({ [decisionId]: 'opt_aprobar', [textId]: 'Cambiado por el token' });
  });
});

describe('lectura de quién decidió', () => {
  const human = { cookie: 'fluxtable_session=sesion-valida' };
  const token = { authorization: `Token ${apiKey}` };
  const sha = (text: string) => createHash('sha256').update(text).digest('hex');
  const patch = async (headers: Record<string, string>, body: unknown) =>
    expect((await patchRow(request('PATCH', `/${rowId}`, headers, body), rowContext())).status).toBe(200);
  const read = async (headers: Record<string, string> = { authorization: `Token ${roKey}` }) => {
    const res = await getDecisions(request('GET', `/${rowId}/decisions`, headers), rowContext());
    expect(res.status).toBe(200);
    return res.json();
  };

  it('el token no puede falsificar _actor_lineage, pero este es de la fila y no de la decisión', async () => {
    await patch(human, { decision: 'opt_aprobar', ...visto });
    const forged = { updatedBy: { actor: 'human', name: 'Cuenta de prueba', timestamp: '2026-01-01T00:00:00Z' } };
    await patch({ ...token, 'x-agent-client': 'human' }, { _actor_lineage: forged, actorLineage: forged });
    const one = await (await getRow(request('GET', `/${rowId}`, token), rowContext())).json();
    const list = await (await listRows(request('GET', '', token), batchContext())).json();
    for (const row of [one, list.results[0]]) {
      expect(row._actor_lineage.updatedBy.actor).not.toBe('human');
      expect(row._actor_lineage.updatedBy.name).not.toBe('Cuenta de prueba');
    }
    // La última escritura fue del token, aunque la decisión sigue siendo humana.
    expect((await read()).decisions[0]).toMatchObject({ actorType: 'user', vigente: true });
  });

  it('confirma la aprobación humana vigente y la huella del texto, sin textos ni correos', async () => {
    await patch(token, { texto_final: 'Texto aprobado' });
    await patch(human, { decision: 'opt_aprobar', textos_vistos: { texto_final: 'Texto aprobado' } });
    const body = await read();
    expect(body).toMatchObject({
      recordId: rowId,
      decisions: [{ field: 'decision', value: 'Aprobar', actorType: 'user', actorId: userId, vigente: true }],
      textos: { texto_final: { sha256: sha('Texto aprobado') } },
    });
    expect(JSON.stringify(body)).not.toMatch(/Texto aprobado|control@example/);
  });

  it('no da por vigente una decisión sin auditoría', async () => {
    await testDb.db.update(schema.records).set({ data: { [decisionId]: 'opt_aprobar', [textId]: 'x' } })
      .where(eq(schema.records.id, rowId));
    expect((await read()).decisions[0]).toMatchObject({ actorType: null, vigente: false });
  });

  it.each([['token', token], ['humano', human]] as const)('caduca si el texto lo cambia un %s', async (_, headers) => {
    await patch(human, { decision: 'opt_aprobar', ...visto });
    await patch(headers, { texto_final: 'Otro' });
    expect((await read()).decisions[0]).toMatchObject({ value: 'Pendiente', vigente: false });
  });

  it('caduca ante un cambio de texto sin reinicio o sin auditoría', async () => {
    await patch(human, { decision: 'opt_aprobar', texto_final: 'Visto' });
    await testDb.db.update(schema.records).set({ data: { [decisionId]: 'opt_aprobar', [textId]: 'Alterado' } })
      .where(eq(schema.records.id, rowId));
    expect((await read()).decisions[0]).toMatchObject({ value: 'Aprobar', vigente: false });
  });

  it('impide al token renombrar el texto decidido', async () => {
    const rename = (headers: Record<string, string>) => patchField(
      new NextRequest(`http://localhost/api/database/fields/${textId}`, {
        method: 'PATCH', headers: { 'content-type': 'application/json', ...headers },
        body: JSON.stringify({ name: 'otro_nombre' }),
      }), { params: Promise.resolve({ fieldId: textId }) });
    expect((await rename(token)).status).toBe(403);
  });

  it('exige acceso a la tabla y no revela filas inexistentes', async () => {
    expect((await getDecisions(request('GET', `/${rowId}/decisions`, {}), rowContext())).status).toBe(401);
    const other = { params: Promise.resolve({ tableId, rowId: userId }) };
    expect((await getDecisions(request('GET', `/${userId}/decisions`, token), other)).status).toBe(404);
  });
});
