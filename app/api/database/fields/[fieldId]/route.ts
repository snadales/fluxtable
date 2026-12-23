import { validFieldOptions } from '@/lib/field-conversion';
import { convertColumn } from '@/lib/convert-column';
import { NextRequest, NextResponse } from 'next/server';
import { db, schema } from '@/db';
import { authorizeTable } from '@/lib/auth/database-access';
import { decidedTextFields, fieldPolicy } from '@/lib/record-policy';
import { eq, and, isNull } from 'drizzle-orm';

interface RouteContext {
  params: Promise<{ fieldId: string }>;
}

export async function GET(req: NextRequest, context: RouteContext) {
  try {
    const { fieldId } = await context.params;
    const field = await db.query.fields.findFirst({
      where: and(eq(schema.fields.id, fieldId), isNull(schema.fields.deletedAt)),
    });

    if (!field) {
      return NextResponse.json({ error: 'Campo no encontrado' }, { status: 404 });
    }

    const access = await authorizeTable(req, field.tableId);
    if (!access.authenticated) return access.response;
    return NextResponse.json(field);
  } catch (err: any) {
    return NextResponse.json({ error: 'Error interno' }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest, context: RouteContext) {
  try {
    const { fieldId } = await context.params;
    const field = await db.query.fields.findFirst({
      where: and(eq(schema.fields.id, fieldId), isNull(schema.fields.deletedAt)),
    });
    if (!field) return NextResponse.json({ error: 'Campo no encontrado' }, { status: 404 });
    const access = await authorizeTable(req, field.tableId);
    if (!access.authenticated) return access.response;
    if (field.protegido && access.actor.actorType !== 'user') {
      return NextResponse.json({ error: 'HUMAN_FIELD_REQUIRED' }, { status: 403 });
    }
    const body = await req.json();
    const { name, type, options, width, order, protegido } = body;
    const policy = fieldPolicy(protegido, access.actor);
    if (policy instanceof NextResponse) return policy;

    const nextType = type === undefined ? field.type : type;
    const nextOptions = options === undefined ? (nextType === field.type ? field.options : {}) : options;
    if (!schema.fields.type.enumValues?.includes(nextType) || !validFieldOptions(nextType, nextOptions) ||
        (name !== undefined && (typeof name !== 'string' || !name.trim()))) {
      return NextResponse.json({ error: 'Nombre, tipo u opciones de campo inválidos' }, { status: 400 });
    }
    if (nextType !== field.type || (nextOptions.format === 'percent') !== (field.options.format === 'percent')) {
      if ((name !== undefined && name !== field.name) || protegido !== undefined ||
          (width !== undefined && width !== field.width) || (order !== undefined && order !== field.order)) {
        return NextResponse.json({ error: 'Guarda la conversión por separado' }, { status: 400 });
      }
      return convertColumn(req, fieldId, { targetType: nextType, options: nextOptions }, true);
    }

    const updates: any = { updatedAt: new Date() };
    if (policy !== undefined) updates.protegido = policy;
    if (name !== undefined) updates.name = name;
    if (options !== undefined) updates.options = options;
    if (width !== undefined) updates.width = width;
    if (order !== undefined) updates.order = order;

    if (access.actor.actorType !== 'user' && name !== undefined) {
      const protectedField = await db.query.fields.findFirst({
        where: and(eq(schema.fields.tableId, field.tableId), eq(schema.fields.name, name), isNull(schema.fields.deletedAt)),
      });
      if (protectedField?.protegido) return NextResponse.json({ error: 'HUMAN_FIELD_REQUIRED' }, { status: 403 });
    }

    // En una tabla con decisiones humanas, renombrar el texto decidido desligaría la aprobación de su contenido.
    if (access.actor.actorType !== 'user' && name !== undefined && name !== field.name &&
        (decidedTextFields.includes(field.name) || decidedTextFields.includes(name))) {
      const siblings = await db.query.fields.findMany({
        where: and(eq(schema.fields.tableId, field.tableId), isNull(schema.fields.deletedAt)),
      });
      if (siblings.some((sibling) => sibling.protegido)) {
        return NextResponse.json({ error: 'HUMAN_FIELD_REQUIRED' }, { status: 403 });
      }
    }

    const [updated] = await db
      .update(schema.fields)
      .set(updates)
      .where(eq(schema.fields.id, fieldId))
      .returning();

    if (!updated) {
      return NextResponse.json({ error: 'Campo no encontrado' }, { status: 404 });
    }

    return NextResponse.json(updated);
  } catch (err: any) {
    console.error('Error actualizando campo:', err);
    return NextResponse.json({ error: 'Error interno actualizando campo' }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest, context: RouteContext) {
  try {
    const { fieldId } = await context.params;
    const field = await db.query.fields.findFirst({
      where: and(eq(schema.fields.id, fieldId), isNull(schema.fields.deletedAt)),
    });
    if (!field) return NextResponse.json({ error: 'Campo no encontrado' }, { status: 404 });
    const access = await authorizeTable(req, field.tableId, 'admin');
    if (!access.authenticated) return access.response;
    if (field.protegido && access.actor.actorType !== 'user') {
      return NextResponse.json({ error: 'HUMAN_FIELD_REQUIRED' }, { status: 403 });
    }

    const [deleted] = await db
      .update(schema.fields)
      .set({ deletedAt: new Date() })
      .where(eq(schema.fields.id, fieldId))
      .returning();

    if (!deleted) {
      return NextResponse.json({ error: 'Campo no encontrado' }, { status: 404 });
    }

    return NextResponse.json({ success: true, message: 'Campo eliminado' });
  } catch (err: any) {
    console.error('Error eliminando campo:', err);
    return NextResponse.json({ error: 'Error interno eliminando campo' }, { status: 500 });
  }
}
