'use strict';
// Datos ficticios del ambiente «Prueba» (snadales/fluxtable#137). Nunca datos reales.
// Se ejecuta dentro del contenedor de la app: node /app/qa/seed.cjs <reiniciar|huella|humo>
const { createHash, createHmac, scryptSync } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const FECHA = '2026-01-15T12:00:00Z';
const uid = (grupo, n) => `${grupo}-0000-4000-8000-${String(n).padStart(12, '0')}`;
const IDS = {
  workspace: uid('0a000000', 1), otroWorkspace: uid('0a000000', 2),
  base: uid('0b000000', 1), table: uid('0e57ab1e', 1), view: uid('0c000000', 1),
  dashboard: uid('0d000000', 1), attachment: uid('0f000000', 1),
};
const campo = n => uid('0f100000', n);
const fila = n => uid('0f200000', n);
const VISTA_SQL = 'tbl_ventas_de_prueba_' + IDS.table.slice(0, 8);
const ROLES = ['superadmin', 'admin', 'editor', 'viewer', 'sinws', 'shared'];
const correo = rol => `qa-${rol}@example.test`;
const CAMPOS = [
  [1, 'Producto', 'text', {}],
  [2, 'Canal', 'select', { options: [
    { id: 'web', value: 'Web', color: 'blue' }, { id: 'tienda', value: 'Tienda', color: 'green' },
    { id: 'feria', value: 'Feria', color: 'orange' },
  ] }],
  [3, 'Monto', 'number', {}],
  [4, 'Fecha', 'date', {}],
  [5, 'Pagado', 'boolean', {}],
  [6, 'Margen', 'number', { format: 'percent' }],
  [7, 'Adjunto', 'attachment', {}],
];
const ARCHIVO = 'qa-nota.txt';
const CONTENIDO = 'Archivo ficticio del ambiente de prueba de FluxTable.\n';

/** Enlaces públicos: el mismo en cada reinicio y sin quedar escritos en el repositorio. */
const enlace = (clave, tipo) => createHmac('sha256', clave).update('fluxtable-qa:' + tipo).digest('base64url');
const sha = valor => createHash('sha256').update(valor).digest('hex');

async function insertar(db, tabla, fila_) {
  const columnas = Object.keys(fila_);
  const valores = columnas.map(c => {
    const v = fila_[c];
    return v !== null && typeof v === 'object' && !Buffer.isBuffer(v) ? JSON.stringify(v) : v;
  });
  await db.query(
    `INSERT INTO "${tabla}" (${columnas.map(c => `"${c}"`).join(', ')}) VALUES (${columnas.map((_, i) => '$' + (i + 1)).join(', ')})`,
    valores);
}

async function tablasPublicas(db) {
  const { rows } = await db.query(
    "SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename");
  return rows.map(r => r.tablename);
}

/** Vacía la base de prueba y vuelve a crear los mismos datos ficticios. */
async function sembrar(db, { clave, dirAdjuntos }) {
  if (!clave || clave.length < 12) throw new Error('QA_PASSWORD ausente o demasiado corta');
  await db.query('BEGIN');
  try {
    await db.query('DROP SCHEMA IF EXISTS bi_views CASCADE');
    const tablas = await tablasPublicas(db);
    await db.query(`TRUNCATE ${tablas.map(t => `public."${t}"`).join(', ')} RESTART IDENTITY CASCADE`);

    const usuarios = {};
    for (const [i, rol] of ROLES.entries()) {
      const email = correo(rol);
      const sal = sha('fluxtable-qa:' + email).slice(0, 32);
      usuarios[rol] = uid('0a100000', i + 1);
      await insertar(db, 'users', {
        id: usuarios[rol], email, name: 'QA ' + rol,
        role: rol === 'superadmin' || rol === 'shared' ? rol : 'member',
        password_hash: `${sal}:${scryptSync(clave, sal, 64).toString('hex')}`,
      });
    }
    await insertar(db, 'workspaces', { id: IDS.workspace, name: 'Prueba', slug: 'prueba' });
    await insertar(db, 'workspaces', { id: IDS.otroWorkspace, name: 'Prueba ajena', slug: 'prueba-ajena' });
    for (const [i, rol] of ['admin', 'editor', 'viewer'].entries()) {
      await insertar(db, 'workspace_members',
        { id: uid('0a200000', i + 1), workspace_id: IDS.workspace, user_id: usuarios[rol], role: rol });
    }
    await insertar(db, 'bases', { id: IDS.base, workspace_id: IDS.workspace, name: 'Comercial de prueba' });
    await insertar(db, 'tables', { id: IDS.table, base_id: IDS.base, name: 'Ventas de prueba', primary_field_id: campo(1) });
    for (const [n, name, type, options] of CAMPOS) {
      await insertar(db, 'fields',
        { id: campo(n), table_id: IDS.table, name, type, options, order: n, is_primary: n === 1 });
    }
    for (let n = 1; n <= 40; n++) {
      const data = {
        [campo(1)]: `Producto ficticio ${String(n).padStart(2, '0')}`,
        [campo(2)]: ['web', 'tienda', 'feria'][n % 3],
        [campo(3)]: 1000 * n,
        [campo(4)]: `2026-01-${String((n % 28) + 1).padStart(2, '0')}`,
        [campo(5)]: n % 2 === 0,
        [campo(6)]: (n * 7) % 101,
        [campo(7)]: n === 1 ? [{ id: IDS.attachment, name: ARCHIVO, url: '/api/v1/attachments/' + IDS.attachment }] : [],
      };
      await insertar(db, 'records', { id: fila(n), table_id: IDS.table, order: n, data });
    }
    const ruta = path.join(dirAdjuntos, ARCHIVO);
    await insertar(db, 'record_attachments', {
      id: IDS.attachment, record_id: fila(1), field_id: campo(7), filename: ARCHIVO, safe_filename: ARCHIVO,
      mime_type: 'text/plain', file_size: Buffer.byteLength(CONTENIDO), storage_path: ruta, is_image: false,
    });
    await insertar(db, 'views', { id: IDS.view, table_id: IDS.table, name: 'Todas las ventas', config: {}, is_default: true });

    await insertar(db, 'bi_dashboards',
      { id: IDS.dashboard, code: 'QA-D001', workspace_id: IDS.workspace, name: 'Ventas de prueba' });
    const tarjetas = [
      { code: 'QA-K001', name: 'Monto total', chart_type: 'kpi',
        query: { tableOrView: `bi_views."${VISTA_SQL}"`, metrics: [{ field: 'monto', aggregation: 'sum', alias: 'Total' }] },
        grid: { x: 0, y: 0, w: 4, h: 3 } },
      { code: 'QA-G001', name: 'Monto por canal', chart_type: 'bar',
        query: { tableOrView: `bi_views."${VISTA_SQL}"`, dimensions: [{ field: 'canal' }],
          metrics: [{ field: 'monto', aggregation: 'sum', alias: 'Monto' }] },
        grid: { x: 4, y: 0, w: 8, h: 4 } },
    ];
    for (const [i, t] of tarjetas.entries()) {
      await insertar(db, 'bi_cards', {
        id: uid('0d100000', i + 1), code: t.code, dashboard_id: IDS.dashboard, name: t.name,
        chart_type: t.chart_type, source_type: 'local_baserow', query_config_json: t.query,
        grid_pos_json: t.grid, order: i + 1,
      });
    }
    // Misma forma que genera lib/bi/generators/views-generator.ts.
    const columnas = [
      'id AS row_id', '"order" AS row_order', 'version AS row_version',
      'created_at AS row_created_at', 'updated_at AS row_updated_at',
      `(data->>'${campo(1)}') AS "producto"`, `(data->>'${campo(2)}') AS "canal"`,
      `public.safe_numeric((data->>'${campo(3)}')) AS "monto"`,
      `public.safe_timestamptz((data->>'${campo(4)}')) AS "fecha"`,
      `CASE WHEN (data->>'${campo(5)}') = 'true' THEN TRUE WHEN (data->>'${campo(5)}') = 'false' THEN FALSE ELSE NULL END AS "pagado"`,
      `public.safe_numeric((data->>'${campo(6)}')) AS "margen"`,
    ];
    await db.query('CREATE SCHEMA bi_views');
    await db.query(`CREATE VIEW bi_views."${VISTA_SQL}" AS SELECT ${columnas.join(', ')} ` +
      `FROM public.records WHERE table_id = '${IDS.table}' AND deleted_at IS NULL`);

    await insertar(db, 'public_links', {
      id: uid('0c100000', 1), kind: 'view', resource_id: IDS.view,
      token_hash: Buffer.from(sha(enlace(clave, 'vista')), 'hex'),
      settings: { fieldIds: CAMPOS.map(([n]) => campo(n)), allowExport: true, allowAttachments: false, showSearch: true },
    });
    await fijarFechas(db);
    await db.query('COMMIT');
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  }
  fs.mkdirSync(dirAdjuntos, { recursive: true });
  for (const nombre of fs.readdirSync(dirAdjuntos)) fs.rmSync(path.join(dirAdjuntos, nombre), { recursive: true });
  fs.writeFileSync(path.join(dirAdjuntos, ARCHIVO), CONTENIDO);
}

/** El enlace del dashboard necesita las revisiones que calcula la app, por eso va aparte. */
async function publicarDashboard(db, { clave, tarjetas }) {
  await db.query('DELETE FROM public_links WHERE kind = $1', ['dashboard']);
  await insertar(db, 'public_links', {
    id: uid('0c100000', 2), kind: 'dashboard', resource_id: IDS.dashboard,
    token_hash: Buffer.from(sha(enlace(clave, 'dashboard')), 'hex'),
    settings: { name: 'Ventas de prueba', cards: tarjetas.map(({ id, revision }) => ({ id, revision })) },
  });
  await fijarFechas(db);
}

// Todas las fechas quedan fijas para que dos reinicios den exactamente lo mismo.
async function fijarFechas(db) {
  const { rows } = await db.query(
    "SELECT c.table_name, c.column_name FROM information_schema.columns c JOIN pg_tables t " +
    "ON t.schemaname = c.table_schema AND t.tablename = c.table_name " +
    "WHERE c.table_schema = 'public' AND c.data_type LIKE 'timestamp%' ORDER BY 1, 2");
  for (const { table_name: tabla, column_name: columna } of rows) {
    await db.query(`UPDATE public."${tabla}" SET "${columna}" = '${FECHA}' WHERE "${columna}" IS NOT NULL`);
  }
}

// Columnas que cambian por el solo hecho de usar la app; no son datos del usuario.
const VOLATILES = { public_links: ['hits', 'csv_downloads', 'attachment_downloads', 'window_start', 'window_hits', 'last_used_at'] };
const EXCLUIDAS = new Set(['sessions', 'audit_logs']);

async function huella(db, { dirAdjuntos }) {
  const conteos = {};
  const hash = createHash('sha256');
  for (const tabla of await tablasPublicas(db)) {
    if (EXCLUIDAS.has(tabla)) continue;
    const quitar = (VOLATILES[tabla] ?? []).map(c => ` - '${c}'`).join('');
    const { rows } = await db.query(`SELECT (to_jsonb(t)${quitar})::text AS f FROM public."${tabla}" t ORDER BY 1`);
    conteos[tabla] = rows.length;
    for (const { f } of rows) hash.update(tabla + f + '\n');
  }
  const archivos = fs.existsSync(dirAdjuntos) ? fs.readdirSync(dirAdjuntos).sort() : [];
  for (const nombre of archivos) hash.update(nombre).update(fs.readFileSync(path.join(dirAdjuntos, nombre)));
  return { huella: hash.digest('hex'), registros: conteos.records ?? 0, adjuntos: archivos.length, conteos };
}

const BASE = 'http://127.0.0.1:3000';

async function pedir(ruta, { sesion, method = 'GET', body } = {}) {
  const respuesta = await fetch(BASE + ruta, {
    method, redirect: 'manual',
    headers: { ...(sesion && { cookie: sesion }), ...(body && { 'content-type': 'application/json' }) },
    body: body && JSON.stringify(body),
  });
  const texto = await respuesta.text();
  if (respuesta.status >= 300) throw new Error(`${method} ${ruta.replace(/\/p\/.*/, '/p/<enlace>')} respondió ${respuesta.status}`);
  return { respuesta, texto };
}

async function entrar(rol, clave) {
  const { respuesta } = await pedir('/api/auth/login', { method: 'POST', body: { email: correo(rol), password: clave } });
  const cookie = respuesta.headers.getSetCookie().find(c => c.startsWith('fluxtable_session='));
  if (!cookie) throw new Error('El acceso no devolvió sesión');
  return cookie.split(';')[0];
}

/** Recorrido corto: entrar, abrir la tabla, editar una celda, dashboard y enlaces públicos. */
async function humo({ clave }) {
  const pasos = [];
  const paso = async (nombre, fn) => { await fn(); pasos.push(nombre); };
  let sesion;
  await paso('acceso', async () => { sesion = await entrar('editor', clave); });
  const filas = `/api/database/rows/table/${IDS.table}`;
  await paso('tabla', async () => {
    const { texto } = await pedir(filas, { sesion });
    if (!texto.includes('Producto ficticio 01')) throw new Error('La tabla no muestra los datos');
  });
  await paso('editar', async () => {
    await pedir(`${filas}/${fila(2)}?user_field_names=true`, { sesion, method: 'PATCH', body: { Monto: 2222 } });
    const { texto } = await pedir(filas, { sesion });
    if (!texto.includes('2222')) throw new Error('La edición no quedó guardada');
  });
  await paso('dashboard', async () => {
    const { texto } = await pedir('/api/bi/query', { sesion, method: 'POST', body: {
      useCache: false,
      queryConfig: { tableOrView: `bi_views."${VISTA_SQL}"`, metrics: [{ field: 'monto', aggregation: 'sum', alias: 'Total' }] },
    } });
    if (!texto.includes('Total')) throw new Error('El dashboard no devolvió datos');
  });
  await paso('adjunto', async () => {
    const { texto } = await pedir('/api/v1/attachments/' + IDS.attachment, { sesion });
    if (texto !== CONTENIDO) throw new Error('El adjunto no coincide');
  });
  await paso('enlace de vista', async () => { await pedir('/p/' + enlace(clave, 'vista')); });
  await paso('enlace de dashboard', async () => { await pedir('/p/d/' + enlace(clave, 'dashboard')); });
  return pasos;
}

async function principal() {
  const accion = process.argv[2];
  const clave = process.env.QA_PASSWORD;
  if (process.env.FLUXTABLE_ENV_LABEL !== 'Prueba') throw new Error('Solo se ejecuta en el ambiente «Prueba»');
  const dirAdjuntos = process.env.LOCAL_STORAGE_PATH;
  if (accion === 'humo') {
    console.log('Recorrido corto correcto: ' + (await humo({ clave })).join(', '));
    return;
  }
  const { Client } = require('pg');
  const db = new Client({ connectionString: process.env.DATABASE_URL });
  await db.connect();
  try {
    if (accion === 'reiniciar') {
      await sembrar(db, { clave, dirAdjuntos });
      const sesion = await entrar('editor', clave);
      const { texto } = await pedir(`/api/bi/dashboards/${IDS.dashboard}/public`, { sesion });
      const tarjetas = JSON.parse(texto).cards;
      if (tarjetas.length !== 2) throw new Error('El dashboard de prueba no tiene sus dos tarjetas publicables');
      await publicarDashboard(db, { clave, tarjetas });
      await db.query('TRUNCATE sessions, audit_logs');
    } else if (accion !== 'huella') {
      throw new Error('Uso: seed.cjs <reiniciar|huella|humo>');
    }
    const resultado = await huella(db, { dirAdjuntos });
    console.log(`huella=${resultado.huella} registros=${resultado.registros} adjuntos=${resultado.adjuntos}`);
  } finally {
    await db.end();
  }
}

module.exports = { IDS, VISTA_SQL, correo, enlace, sembrar, publicarDashboard, huella };

if (require.main === module) {
  principal().catch(error => { console.error(error.message); process.exit(1); });
}
