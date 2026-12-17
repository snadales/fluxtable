import { and, asc, eq } from 'drizzle-orm';
import { NextRequest, NextResponse } from 'next/server';
import { db, schema } from '@/db';
import { authorizeTable } from '@/lib/auth/database-access';
import { gridViewConfig, gridViewInput } from '@/lib/grid-view-config';

interface Context {
  params: Promise<{ tableId: string }>;
}

export async function GET(req: NextRequest, { params }: Context) {
  const { tableId } = await params;
  const access = await authorizeTable(req, tableId);
  if (!access.authenticated) return access.response;

  const savedViews = await db.select({
    id: schema.views.id,
    name: schema.views.name,
    config: schema.views.config,
  }).from(schema.views)
    .where(and(eq(schema.views.tableId, access.tableId), eq(schema.views.type, 'grid')))
    .orderBy(asc(schema.views.order), asc(schema.views.name), asc(schema.views.id));

  return NextResponse.json(savedViews.flatMap((view) => {
    const config = gridViewConfig.safeParse(view.config);
    return config.success ? [{ ...view, config: config.data }] : [];
  }));
}

export async function POST(req: NextRequest, { params }: Context) {
  const { tableId } = await params;
  const access = await authorizeTable(req, tableId);
  if (!access.authenticated) return access.response;

  const view = gridViewInput.safeParse(await req.json().catch(() => null));
  if (!view.success) {
    return NextResponse.json({ error: 'La vista no tiene un nombre y una configuración válidos.' }, { status: 400 });
  }

  const [saved] = await db.insert(schema.views).values({
    tableId: access.tableId,
    type: 'grid',
    ...view.data,
  }).returning({ id: schema.views.id, name: schema.views.name, config: schema.views.config });
  return NextResponse.json(saved, { status: 201 });
}
