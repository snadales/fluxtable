import { and, desc, eq, sql } from 'drizzle-orm';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { db, schema } from '@/db';
import { requireAuth } from '@/lib/auth/auth-guard';
import { actorOf, authorizeDashboard, publicationAccess } from '@/lib/auth/dashboard-access';
import { dashboardCards } from '@/lib/public/dashboard-cards';
import { activeLink, issueToken, publicHeaders } from '@/lib/public/links';
import { selectedCards } from '@/lib/public/dashboard';
import { auditPublicLink } from '@/lib/public/audit';

const links = schema.publicLinks;
const summary = {
  id: links.id, createdAt: links.createdAt, expiresAt: links.expiresAt, hits: links.hits, settings: links.settings,
};
const create = z.object({
  cards: selectedCards,
  expiresInDays: z.union([z.literal(7), z.literal(30), z.literal(90)]).nullish(),
}).strict();
const target = z.object({ linkId: z.string().uuid() }).strict();
const reply = (data: unknown, status = 200) => NextResponse.json(data, { status, headers: publicHeaders });
const missing = () => reply({ error: 'Recurso no disponible.' }, 404);

async function manage(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAuth(req);
  if (!auth.authenticated) return auth.response;
  const actor = actorOf(auth.user);
  const access = await authorizeDashboard(actor, (await params).id, 'edit');
  if (!access.ok) return access.response;
  const { dashboard } = access;
  const byToken = auth.user.isApiToken;
  if (byToken) {
    // Las tarjetas pueden mezclar tablas: el token debe escribir en todo el workspace del dashboard.
    const { mode, tables } = auth.user.permissions ?? {};
    if (auth.user.workspaceId !== dashboard.workspaceId || mode !== 'read_write' || tables !== 'all') {
      return reply({ error: 'Se requiere un token de escritura sobre todas las tablas del workspace.' }, 403);
    }
  } else {
    const status = await publicationAccess(actor, dashboard.workspaceId);
    if (status !== 200) return reply({ error: 'Recurso no disponible.' }, status);
  }
  const audit = (linkId: string, operation: 'create' | 'rotate' | 'revoke', expiresAt?: Date | null) =>
    auditPublicLink(req, auth.user, { workspaceId: dashboard.workspaceId, tableId: dashboard.id, linkId,
      kind: 'dashboard', resourceId: dashboard.id, operation, expiresAt });
  const scope = and(activeLink('dashboard'), eq(links.resourceId, dashboard.id));
  if (req.method === 'GET') {
    const { allowed, excluded } = await dashboardCards(dashboard);
    const active = await db.select(summary).from(links).where(scope).orderBy(desc(links.createdAt));
    const cards = allowed.map(({ id, name, revision, source }) => ({ id, name, revision, table: source.table }));
    return reply({ links: active, cards, excluded });
  }
  if (req.headers.get('sec-fetch-site') === 'cross-site') return reply({ error: 'Origen inválido.' }, 403);
  const body = await req.json().catch(() => null);
  const selected = target.safeParse(body);
  if (req.method === 'DELETE') {
    if (!selected.success) return reply({ error: 'Indica el enlace.' }, 400);
    const [revoked] = await db.update(links).set({ revokedAt: sql`now()` })
      .where(and(scope, eq(links.id, selected.data.linkId))).returning({ id: links.id });
    if (!revoked) return missing();
    await audit(revoked.id, 'revoke');
    return new NextResponse(null, { status: 204, headers: publicHeaders });
  }
  const { token, tokenHash } = issueToken();
  const url = '/p/d/' + token;
  if (selected.success) {
    const [link] = await db.update(links).set({ tokenHash })
      .where(and(scope, eq(links.id, selected.data.linkId))).returning(summary);
    if (!link) return missing();
    await audit(link.id, 'rotate', link.expiresAt);
    return reply({ link, url });
  }
  const input = create.safeParse(body);
  if (!input.success) return reply({ error: 'Elige entre 1 y 100 tarjetas y una caducidad válida.' }, 400);
  const { cards, expiresInDays } = input.data;
  const { allowed } = await dashboardCards(dashboard, cards.map(c => c.id));
  if (allowed.length !== cards.length || !cards.every(c => allowed.some(a => c.id === a.id && c.revision === a.revision))) {
    return reply({ error: 'La selección cambió. Vuelve a abrir el diálogo.' }, 409);
  }
  const [link] = await db.insert(links).values({
    kind: 'dashboard', resourceId: dashboard.id, tokenHash, createdBy: byToken ? null : actor.id,
    settings: { cards, name: dashboard.name },
    expiresAt: expiresInDays ? new Date(Date.now() + expiresInDays * 86_400_000) : null,
  }).returning(summary);
  await audit(link.id, 'create', link.expiresAt);
  return reply({ link, url }, 201);
}

export { manage as GET, manage as POST, manage as DELETE };
