import { issueToken } from '@/lib/public/links';
import { and, desc, eq, sql } from 'drizzle-orm';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { db, schema } from '@/db';
import { requireAuth } from '@/lib/auth/auth-guard';
import { hasRole, isUuid, tableAccess } from '@/lib/auth/database-access';
import { activeViewLink, linkSettings, publicHeaders, switches, viewDefinition } from '@/lib/public/view';
import { attachmentOrigin } from '@/lib/public/origin';
import { auditPublicLink } from '@/lib/public/audit';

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
  const { viewId } = await params;
  if (!isUuid(viewId)) return missing();
  const [view] = await db.select().from(views).where(and(eq(views.id, viewId), eq(views.scope, 'shared')));
  if (!view) return missing();
  const byToken = auth.user.isApiToken;
  const access = await tableAccess(auth.user, view.tableId, 'editor');
  if (!access.authenticated) {
    // Un token sin escritura o de otro workspace recibe 403, sin distinguir si la vista existe.
    return byToken ? reply({ error: 'Se requiere un token con permiso de escritura sobre la tabla.' }, 403) : access.response;
  }
  if (!byToken) {
    // Publicar con sesión requiere membresía incluso si el usuario administra la instalación.
    if (!access.membershipRole) return missing();
    if (!hasRole(access.membershipRole, 'editor')) return reply({ error: 'Se requiere permiso de edición.' }, 403);
  }
  const audit = (linkId: string, operation: 'create' | 'rotate' | 'revoke', expiresAt?: Date | null) =>
    auditPublicLink(req, auth.user, { workspaceId: access.workspaceId, tableId: view.tableId, linkId,
      kind: 'view', resourceId: viewId, operation, expiresAt });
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
    if (!revoked) return missing();
    await audit(revoked.id, 'revoke');
    return new NextResponse(null, { status: 204, headers: publicHeaders });
  }

  const { token, tokenHash } = issueToken();
  const url = '/p/' + token;
  if (selected.success) {
    // Rotación atómica: también invalida las firmas emitidas para el token anterior.
    const [rotated] = await db.update(links).set({ tokenHash })
      .where(and(scope, eq(links.id, selected.data.linkId))).returning(summary);
    if (!rotated) return missing();
    await audit(rotated.id, 'rotate', rotated.expiresAt);
    return reply({ link: rotated, url });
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
    kind: 'view', resourceId: viewId, tokenHash, createdBy: byToken ? null : auth.user.id, settings: settings.data,
    expiresAt: expiresInDays ? new Date(Date.now() + expiresInDays * 86_400_000) : null,
  }).returning(summary);
  await audit(link.id, 'create', link.expiresAt);
  return reply({ link, url }, 201);
}

export { manage as GET, manage as POST, manage as DELETE };
