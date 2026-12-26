import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth/auth-guard';
import { db } from '@/db';
import { biFolders, bases } from '@/db/schema';
import { eq, asc, and, isNull, inArray } from 'drizzle-orm';
import {
  actorOf, creationWorkspace, dashboardsByIds, findFolder, forbidden, foreignContainer, visibleDashboardIds, workspaceIdsFor,
} from '@/lib/auth/dashboard-access';
import { isUuid } from '@/lib/auth/database-access';

/** Carpetas que contienen dashboards visibles, más sus ancestros (para armar el árbol). */
async function visibleFolderIds(dashboardIds: string[]): Promise<string[]> {
  const dashboards = await dashboardsByIds(dashboardIds);
  const ids = new Set<string>();
  let frontier = dashboards.map((d) => d.folderId).filter((x): x is string => Boolean(x));
  while (frontier.length > 0) {
    const fresh = frontier.filter((id) => !ids.has(id));
    if (fresh.length === 0) break;
    fresh.forEach((id) => ids.add(id));
    const rows = await db.query.biFolders.findMany({ where: inArray(biFolders.id, fresh) });
    frontier = rows.map((r) => r.parentId).filter((x): x is string => Boolean(x));
  }
  return [...ids];
}

export async function GET(req: NextRequest) {
  const auth = await requireAuth(req);
  if (!auth.authenticated) return auth.response;

  try {
    const { searchParams } = new URL(req.url);
    const baseId = searchParams.get('base_id');
    const parentId = searchParams.get('parent_id');

    let conditions: any[] = [];

    // #54: un invitado solo ve las carpetas de sus dashboards compartidos.
    const actor = actorOf(auth.user);
    const visible = await visibleDashboardIds(actor);
    if (visible) {
      const folderIds = await visibleFolderIds(visible);
      // Además, todas las carpetas (aunque estén vacías) de los workspaces propios.
      const member = actor.role === 'shared' ? [] : await workspaceIdsFor(actor, 'viewer');
      if (member.length > 0) {
        const own = await db.select({ id: biFolders.id }).from(biFolders).where(inArray(biFolders.workspaceId, member));
        folderIds.push(...own.map((f) => f.id));
      }
      if (folderIds.length === 0) return NextResponse.json({ folders: [] });
      conditions.push(inArray(biFolders.id, folderIds));
    }

    if (baseId) {
      conditions.push(eq(biFolders.baseId, baseId as any));
    }
    if (parentId !== null && parentId !== undefined) {
      if (parentId === 'root') {
        conditions.push(isNull(biFolders.parentId));
      } else {
        conditions.push(eq(biFolders.parentId, parentId as any));
      }
    }

    const folders = await db.query.biFolders.findMany({
      where: conditions.length > 0 ? and(...conditions) : undefined,
      orderBy: [asc(biFolders.order), asc(biFolders.name)],
    });

    return NextResponse.json({ folders });
  } catch (err: any) {
    return NextResponse.json(
      { error: 'GET_FOLDERS_ERROR', message: err.message },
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
    if (actor.role === 'shared') return forbidden('Los invitados no pueden crear carpetas');
    const parent = body.parentId ? await findFolder(actor, body.parentId) : null;
    if (body.parentId && !parent) return foreignContainer();
    const target = await creationWorkspace(actor, body.workspaceId, parent?.workspaceId);
    if (!target.ok) return target.response;
    const { workspaceId } = target;
    if (parent && parent.workspaceId !== workspaceId) return foreignContainer();
    if (body.baseId) {
      const base = isUuid(body.baseId)
        ? await db.query.bases.findFirst({ where: eq(bases.id, body.baseId) })
        : undefined;
      if (base?.workspaceId !== workspaceId) return foreignContainer();
    }

    const [created] = await db
      .insert(biFolders)
      .values({
        workspaceId,
        baseId: body.baseId || null,
        name: body.name || 'Nueva Carpeta',
        code: body.code?.trim() || null,
        icon: body.icon || '📁',
        color: body.color || 'blue',
        parentId: body.parentId || null,
        order: body.order || 0,
      })
      .returning();

    return NextResponse.json({ folder: created }, { status: 201 });
  } catch (err: any) {
    return NextResponse.json(
      { error: 'CREATE_FOLDER_ERROR', message: err.message },
      { status: 500 }
    );
  }
}
