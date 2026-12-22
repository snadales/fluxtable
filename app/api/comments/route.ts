import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/db';
import { comments } from '@/db/schema';
import { authorizeComment } from '@/lib/auth/comment-access';
import { eq, and, asc } from 'drizzle-orm';
import { z } from 'zod';

const targetTypes = z.enum(['row', 'table', 'dashboard', 'card']);
const createCommentSchema = z.object({
  targetType: targetTypes,
  targetId: z.string().min(1),
  content: z.string().min(1, 'El comentario no puede estar vacío'),
});

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const targetType = targetTypes.safeParse(searchParams.get('targetType'));
    const targetId = searchParams.get('targetId');

    if (!targetType.success || !targetId) {
      return NextResponse.json(
        { error: 'targetType y targetId son requeridos' },
        { status: 400 }
      );
    }

    const access = await authorizeComment(request, { targetType: targetType.data, targetId });
    if (access instanceof NextResponse) return access;
    const results = await db
      .select()
      .from(comments)
      .where(
        and(
          eq(comments.targetType, targetType.data),
          eq(comments.targetId, targetId)
        )
      )
      .orderBy(asc(comments.createdAt));

    return NextResponse.json(results);
  } catch (error: any) {
    console.error('Error listando comentarios:', error);
    return NextResponse.json(
      { error: 'Error interno al consultar comentarios' },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const validated = createCommentSchema.parse(body);

    const access = await authorizeComment(request, validated);
    if (access instanceof NextResponse) return access;
    const { user } = access;
    const [created] = await db
      .insert(comments)
      .values({
        targetType: validated.targetType,
        targetId: validated.targetId,
        userId: user.id,
        authorName: user.name || user.email,
        authorEmail: user.email,
        content: validated.content,
        resolved: false,
      })
      .returning();

    return NextResponse.json(created, { status: 201 });
  } catch (error: any) {
    if (error instanceof z.ZodError) {
      return NextResponse.json(
        { error: 'Validación fallida', details: error.flatten().fieldErrors },
        { status: 400 }
      );
    }
    console.error('Error creando comentario:', error);
    return NextResponse.json(
      { error: 'Error interno al crear comentario' },
      { status: 500 }
    );
  }
}
