// Regresión del ambiente «Prueba» (snadales/fluxtable#137): reinicio repetible, datos ficticios y aislamiento.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { createTestDb } from '@/lib/auth/__tests__/pglite-db';
import * as s from '@/db/schema';
import { verifyPassword } from '@/lib/auth/auth-guard';
import { dashboardCards, cardData } from '@/lib/public/dashboard-cards';
import { viewDefinition } from '@/lib/public/view';
import { GET as version } from '@/app/api/v1/version/route';

const state = vi.hoisted(() => ({ test: null as Awaited<ReturnType<typeof createTestDb>> | null }));
vi.mock('@/db', async () => ({ schema: await vi.importActual('@/db/schema'), get db() { return state.test!.db; } }));

const qa = createRequire(import.meta.url)('../qa/seed.cjs');
const clave = 'clave-solo-de-esta-prueba';
let dirAdjuntos: string;
const client = () => ({ query: (q: string, p?: unknown[]) => state.test!.client.query(q, p) });
const sembrar = async () => {
  await qa.sembrar(client(), { clave, dirAdjuntos });
  const [dashboard] = await state.test!.db.select().from(s.biDashboards);
  const { allowed } = await dashboardCards(dashboard);
  await qa.publicarDashboard(client(), { clave, tarjetas: allowed });
  return qa.huella(client(), { dirAdjuntos });
};

beforeAll(async () => {
  dirAdjuntos = mkdtempSync(join(tmpdir(), 'ft-qa-'));
  state.test = await createTestDb({ migrations: true });
});
afterAll(async () => {
  await state.test?.client.close();
  rmSync(dirAdjuntos, { recursive: true, force: true });
});

it('dos reinicios dan exactamente los mismos datos, aun después de usar la instancia', async () => {
  const primera = await sembrar();
  await state.test!.db.insert(s.workspaces).values({ name: 'QA-basura', slug: 'qa-basura' });
  const segunda = await sembrar();
  expect(segunda.huella).toBe(primera.huella);
  expect(segunda).toMatchObject({ registros: 40, adjuntos: 1 });
});

it('solo tiene datos ficticios, con acceso y dashboard que la app acepta', async () => {
  await sembrar();
  const users = await state.test!.db.select().from(s.users);
  expect(users.map(u => u.email).every(e => /^qa-[a-z]+@example\.test$/.test(e))).toBe(true);
  expect(verifyPassword(clave, users[0].passwordHash!)).toBeTruthy();
  const [dashboard] = await state.test!.db.select().from(s.biDashboards);
  const { allowed, excluded } = await dashboardCards(dashboard);
  expect(excluded).toBe(0);
  const total = await cardData(allowed[0]);
  expect(Number(total.rows[0][0])).toBe(820000);
  const [view] = await state.test!.db.select().from(s.views);
  expect((await viewDefinition(view))?.visible).toHaveLength(7);
  const sql = await state.test!.client.query<{ n: number }>(`SELECT count(*)::int AS n FROM bi_views."${qa.VISTA_SQL}"`);
  expect(sql.rows[0].n).toBe(40);
});

it('la instancia de prueba no comparte base, adjuntos, claves, redes ni puertos con producción', () => {
  const prueba = readFileSync('scripts/qa/compose.yaml', 'utf8');
  expect(prueba).toContain('name: fluxtable-qa');
  expect(prueba).toContain('"127.0.0.1:${QA_PORT:-8197}:3000"');
  expect(prueba).not.toMatch(/container_name: fluxtable-(app|db)\b/);
  expect(prueba).not.toMatch(/external:|env_file|\.\/data\/|\$\{(POSTGRES_PASSWORD|APP_SECRET|DATABASE_URL)\b|ODOO|VOZ_|PIMCORE|GOOGLE_|WEBHOOK/);
  expect(prueba).toContain('enable_ip_masquerade: "false"');
});

it('muestra el aviso «Prueba» solo cuando la instancia lo declara', async () => {
  vi.stubEnv('FLUXTABLE_ENV_LABEL', '');
  expect((await (await version()).json()).etiqueta).toBe('');
  vi.stubEnv('FLUXTABLE_ENV_LABEL', 'Prueba');
  expect((await (await version()).json()).etiqueta).toBe('Prueba');
  vi.unstubAllEnvs();
  expect(readFileSync('app/layout.tsx', 'utf8')).toContain('<EnvBanner />');
});
