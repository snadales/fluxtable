import { validFieldOptions } from '@/lib/field-conversion';
import { NextRequest, NextResponse } from 'next/server';
import { db, schema } from '@/db';
import { eq, and, isNull } from 'drizzle-orm';
import { authorizeTable, hasRole } from '@/lib/auth/database-access';
import { fieldPolicy } from '@/lib/record-policy';

interface RouteContext {
  params: Promise<{ tableId: string }>;
}

export async function GET(req: NextRequest, context: RouteContext) {
  try {
    const { tableId: rawTableId } = await context.params;
    const access = await authorizeTable(req, rawTableId);
    if (!access.authenticated) return access.response;
    const { tableId } = access;

    const tableFields = await db
      .select()
      .from(schema.fields)
      .where(and(eq(schema.fields.tableId, tableId as any), isNull(schema.fields.deletedAt)))
      .orderBy(schema.fields.order);

    const publish = access.actor.actorType === 'user' && access.membershipRole && hasRole(access.membershipRole, 'editor');
    return NextResponse.json(tableFields, { headers: {
      'X-Workspace-Role': access.role, 'X-Can-Publish': String(!!publish),
    } });
  } catch (err: any) {
    console.error('Error listando campos:', err);
    return NextResponse.json({ error: 'Error interno del servidor' }, { status: 500 });
  }
}

export async function POST(req: NextRequest, context: RouteContext) {
  try {
    const { tableId: rawTableId } = await context.params;
    const access = await authorizeTable(req, rawTableId);
    if (!access.authenticated) return access.response;
    const { tableId } = access;

    const body = await req.json();
    const { name, type = 'text', options = {}, width = 180, isPrimary = false, protegido } = body;
    const policy = fieldPolicy(protegido, access.actor);
    if (policy instanceof NextResponse) return policy;

    if (!schema.fields.type.enumValues?.includes(type) || !validFieldOptions(type, options)) {
      return NextResponse.json({ error: 'Tipo u opciones de campo inválidos' }, { status: 400 });
    }
    if (typeof name !== 'string' || !name.trim()) {
      return NextResponse.json({ error: 'El nombre del campo es requerido' }, { status: 400 });
    }

    // Calcular el siguiente orden
    const existing = await db
      .select({ order: schema.fields.order })
      .from(schema.fields)
      .where(and(eq(schema.fields.tableId, tableId as any), isNull(schema.fields.deletedAt)));

    const maxOrder = existing.reduce((max, f) => Math.max(max, f.order), 0);

    const [createdField] = await db
      .insert(schema.fields)
      .values({
        tableId: tableId as any,
        name: name.trim(),
        type: type as any,
        options,
        width,
        order: maxOrder + 1,
        isPrimary,
        protegido: policy,
      })
      .returning();

    return NextResponse.json(createdField, { status: 201 });
  } catch (err: any) {
    console.error('Error creando campo:', err);
    return NextResponse.json({ error: 'Error interno creando campo' }, { status: 500 });
  }
}
