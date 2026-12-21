import { and, eq } from 'drizzle-orm';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { db, schema } from '@/db';
import { authorizeTable } from '@/lib/auth/database-access';
import { gridViewInput } from '@/lib/grid-view-config';

interface Context {
  params: Promise<{ tableId: string; viewId: string }>;
}

export async function PATCH(req: NextRequest, { params }: Context) {
  const { tableId, viewId } = await params;
  const access = await authorizeTable(req, tableId);
  if (!access.authenticated) return access.response;

  const view = gridViewInput.safeParse(await req.json().catch(() => null));
  if (!view.success || !z.string().uuid().safeParse(viewId).success) {
    return NextResponse.json({ error: 'La vista no tiene un identificador y una configuración válidos.' }, { status: 400 });
  }

  const [saved] = await db.update(schema.views)
    .set({ ...view.data, updatedAt: new Date() })
    .where(and(eq(schema.views.id, viewId), eq(schema.views.tableId, access.tableId), eq(schema.views.type, 'grid')))
    .returning({ id: schema.views.id, name: schema.views.name, config: schema.views.config });
  if (!saved) return NextResponse.json({ error: 'Vista no encontrada.' }, { status: 404 });
  return NextResponse.json(saved);
}

export async function DELETE(req: NextRequest, { params }: Context) {
  const { tableId, viewId } = await params;
  const access = await authorizeTable(req, tableId, 'editor');
  if (!access.authenticated) return access.response;
  if (!z.string().uuid().safeParse(viewId).success) {
    return NextResponse.json({ error: 'Identificador de vista inválido.' }, { status: 400 });
  }
  const [deleted] = await db.delete(schema.views)
    .where(and(eq(schema.views.id, viewId), eq(schema.views.tableId, access.tableId), eq(schema.views.type, 'grid')))
    .returning({ id: schema.views.id });
  if (!deleted) return NextResponse.json({ error: 'Vista no encontrada.' }, { status: 404 });
  return new NextResponse(null, { status: 204 });
}
