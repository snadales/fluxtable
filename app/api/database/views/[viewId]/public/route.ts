import { createHash, randomBytes } from 'node:crypto';
import { and, desc, eq, sql } from 'drizzle-orm';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { db, schema } from '@/db';
import { requireAuth } from '@/lib/auth/auth-guard';
import { hasRole, isUuid, tableAccess } from '@/lib/auth/database-access';
import { activeViewLink, linkSettings, publicHeaders, switches, viewDefinition } from '@/lib/public/view';
import { attachmentOrigin } from '@/lib/public/origin';

const { publicLinks: links, views } = schema;
type Context = { params: Promise<{ viewId: string }> };
const create = switches.partial().extend({
  expiresInDays: z.union([z.literal(7), z.literal(30), z.literal(90)]).nullish(),
  hiddenFieldIds: z.array(z.string().uuid()).max(1000).default([]),
  fieldIds: linkSettings.shape.fieldIds.optional(),
  updatedAt: z.string().datetime().optional(),
}).strict();
const target = z.object({ linkId: z.string().uuid() }).strict();
const reply = (data: unknown, status = 200) => NextResponse.json(data, { status, headers: publicHeaders });
const missing = () => reply({ error: 'Recurso no disponible.' }, 404);

async function manage(req: NextRequest, { params }: Context) {
  const auth = await requireAuth(req);
  if (!auth.authenticated) return auth.response;
  if (auth.user.isApiToken) return reply({ error: 'Se requiere una sesión.' }, 403);
  const { viewId } = await params;
  if (!isUuid(viewId)) return missing();
  const [view] = await db.select().from(views).where(and(eq(views.id, viewId), eq(views.scope, 'shared')));
  if (!view) return missing();
  // Publicar requiere membresía incluso si el usuario administra la instalación.
  const access = await tableAccess(auth.user, view.tableId, 'editor');
  if (!access.authenticated) return access.response;
  if (!access.membershipRole) return missing();
  if (!hasRole(access.membershipRole, 'editor')) return reply({ error: 'Se requiere permiso de edición.' }, 403);
  const scope = and(activeViewLink(), eq(links.resourceId, viewId));
  const summary = {
    id: links.id, createdAt: links.createdAt, expiresAt: links.expiresAt, hits: links.hits,
    csvDownloads: links.csvDownloads, attachmentDownloads: links.attachmentDownloads, settings: links.settings,
  };
  if (req.method === 'GET') {
    const definition = await viewDefinition(view);
    const active = await db.select(summary).from(links).where(scope).orderBy(desc(links.createdAt));
    return reply({ links: active, attachmentsReady: !!attachmentOrigin(), updatedAt: view.updatedAt,
      fields: definition?.visible.map(({ id, name, type }) => ({ id, name, type })) ?? [] });
  }
  if (req.headers.get('sec-fetch-site') === 'cross-site') return reply({ error: 'Origen inválido.' }, 403);
  const body = await req.json().catch(() => null);
  const selected = target.safeParse(body);
  if (req.method === 'DELETE') {
    if (!selected.success) return reply({ error: 'Indica el enlace.' }, 400);
    const [revoked] = await db.update(links).set({ revokedAt: sql`now()` })
      .where(and(scope, eq(links.id, selected.data.linkId))).returning({ id: links.id });
    return revoked ? new NextResponse(null, { status: 204, headers: publicHeaders }) : missing();
  }

  const token = randomBytes(32).toString('base64url');
  const tokenHash = createHash('sha256').update(token).digest('hex');
  const url = '/p/' + token;
  if (selected.success) {
    // Rotación atómica: también invalida las firmas emitidas para el token anterior.
    const [rotated] = await db.update(links).set({ tokenHash })
      .where(and(scope, eq(links.id, selected.data.linkId))).returning(summary);
    return rotated ? reply({ link: rotated, url }) : missing();
  }
  const input = create.safeParse(body);
  if (!input.success) return reply({ error: 'Opciones inválidas.' }, 400);
  const { expiresInDays, hiddenFieldIds, fieldIds, updatedAt, ...options } = input.data;
  if (updatedAt && updatedAt !== view.updatedAt.toISOString()) return reply({ error: 'La vista cambió. Vuelve a abrir el diálogo.' }, 409);
  const definition = await viewDefinition(view);
  const allowAttachments = options.allowAttachments !== false && !!attachmentOrigin();
  const settings = linkSettings.safeParse({
    allowExport: true, showSearch: true, ...options, allowAttachments,
    fieldIds: definition?.visible.filter(f => !hiddenFieldIds.includes(f.id) &&
      (!fieldIds || fieldIds.includes(f.id)) && (allowAttachments || f.type !== 'attachment')).map(f => f.id),
  });
  if (!settings.success) return reply({ error: 'Revisa los filtros y elige al menos una columna visible.' }, 400);
  const [link] = await db.insert(links).values({
    kind: 'view', resourceId: viewId, tokenHash, createdBy: auth.user.id, settings: settings.data,
    expiresAt: expiresInDays ? new Date(Date.now() + expiresInDays * 86_400_000) : null,
  }).returning(summary);
  return reply({ link, url }, 201);
}

export { manage as GET, manage as POST, manage as DELETE };
