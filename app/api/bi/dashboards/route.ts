import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth/auth-guard';
import { db } from '@/db';
import { biDashboards, biDashboardTabs } from '@/db/schema';
import { eq, desc, asc, inArray } from 'drizzle-orm';
import {
  actorOf, creationWorkspace, findFolder, forbidden, foreignContainer, visibleDashboardIds, workspaceIdsFor,
} from '@/lib/auth/dashboard-access';

export async function GET(req: NextRequest) {
  const auth = await requireAuth(req);
  if (!auth.authenticated) return auth.response;

  try {
    // #54: un invitado (rol `shared`) solo ve los dashboards compartidos con su correo.
    const actor = actorOf(auth.user);
    const canCreate = (await workspaceIdsFor(actor, 'editor')).length > 0;
    const visible = await visibleDashboardIds(actor);
    if (visible && visible.length === 0) return NextResponse.json({ dashboards: [], canCreate });

    const dashboards = await db.query.biDashboards.findMany({
      where: visible ? inArray(biDashboards.id, visible) : undefined,
      orderBy: [asc(biDashboards.code)],
    });

    const tabs = await db.query.biDashboardTabs.findMany({
      where: visible ? inArray(biDashboardTabs.dashboardId, visible) : undefined,
      orderBy: [asc(biDashboardTabs.order)],
    });

    const dashboardsWithTabs = dashboards.map((d) => ({
      ...d,
      tabs: tabs.filter((t) => t.dashboardId === d.id),
    }));

    return NextResponse.json({ dashboards: dashboardsWithTabs, canCreate });
  } catch (err: any) {
    return NextResponse.json(
      { error: 'GET_DASHBOARDS_ERROR', message: err.message },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  const auth = await requireAuth(req);
  if (!auth.authenticated) return auth.response;

  try {
    const body = await req.json();
    const actor = actorOf(auth.user);
    if (actor.role === 'shared') return forbidden('Los invitados no pueden crear dashboards');
    const folder = body.folderId ? await findFolder(actor, body.folderId) : null;
    if (body.folderId && !folder) return foreignContainer();
    const target = await creationWorkspace(actor, body.workspaceId, folder?.workspaceId);
    if (!target.ok) return target.response;
    const { workspaceId } = target;
    if (folder && folder.workspaceId !== workspaceId) return foreignContainer();

    // Generar código único correlativo (D001, D002...)
    let code = body.code;
    if (!code) {
      const existing = await db.query.biDashboards.findMany({
        orderBy: [desc(biDashboards.createdAt)],
      });
      const count = existing.length + 1;
      code = `D${String(count).padStart(3, '0')}`;
    }

    const [created] = await db
      .insert(biDashboards)
      .values({
        code,
        workspaceId,
        folderId: body.folderId || null,
        name: body.name || 'Nuevo Dashboard',
        description: body.description || '',
        icon: body.icon || 'layout-dashboard',
        isFavorite: Boolean(body.isFavorite),
        autoRefreshInterval: body.autoRefreshInterval || 0,
        layoutJson: body.layoutJson || [],
        tags: body.tags || [],
        createdById: auth.user.isApiToken || auth.user.id.startsWith('usr_') ? null : auth.user.id,
      })
      .returning();

    // Crear pestaña por defecto "Resumen"
    const [defaultTab] = await db
      .insert(biDashboardTabs)
      .values({
        dashboardId: created.id,
        name: 'Resumen Principal',
        order: 0,
      })
      .returning();

    return NextResponse.json(
      { dashboard: { ...created, tabs: [defaultTab] } },
      { status: 201 }
    );
  } catch (err: any) {
    return NextResponse.json(
      { error: 'CREATE_DASHBOARD_ERROR', message: err.message },
      { status: 500 }
    );
  }
}
