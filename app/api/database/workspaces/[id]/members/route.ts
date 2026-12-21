import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/db';
import { users, workspaceMembers, workspaces } from '@/db/schema';
import { and, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { requireAuth } from '@/lib/auth/auth-guard';
import { authorizeWorkspace, isUuid, workspaceRoles, type WorkspaceRole } from '@/lib/auth/database-access';

type Context = { params: Promise<{ id: string }> };
const invitation = z.object({
  email: z.string().trim().toLowerCase().email(),
  role: z.enum(workspaceRoles).default('editor'),
});
function error(status: number, message: string) {
  return NextResponse.json({ ok: false, error: message }, { status });
}

export async function GET(request: NextRequest, { params }: Context) {
  const auth = await requireAuth(request);
  if (!auth.authenticated) return auth.response;
  const access = await authorizeWorkspace(auth.user, (await params).id, 'admin');
  if (!access.authenticated) return access.response;
  const members = await db.select({
    id: workspaceMembers.id, workspaceId: workspaceMembers.workspaceId, userId: workspaceMembers.userId,
    role: workspaceMembers.role, createdAt: workspaceMembers.createdAt,
    userEmail: users.email, userName: users.name,
  }).from(workspaceMembers).innerJoin(users, eq(workspaceMembers.userId, users.id))
    .where(eq(workspaceMembers.workspaceId, access.workspaceId));
  return NextResponse.json({ ok: true, members });
}

function protectOwner(actor: WorkspaceRole, current: WorkspaceRole | undefined,
  next: WorkspaceRole | undefined, roles: WorkspaceRole[]) {
  if (actor !== 'owner' && (current === 'owner' || next === 'owner')) {
    return error(403, 'Solo un propietario puede gestionar propietarios');
  }
  if (current === 'owner' && next !== 'owner' && roles.filter(r => r === 'owner').length === 1) {
    return error(409, 'El espacio debe conservar un propietario');
  }
  if (!next && roles.length === 1) return error(409, 'No puedes eliminar al único miembro');
}

async function changeMember(request: NextRequest, { params }: Context, remove: boolean) {
  const auth = await requireAuth(request);
  if (!auth.authenticated) return auth.response;
  const { id } = await params;
  if (!isUuid(id)) return error(404, 'Espacio no encontrado');
  const body = remove ? null : await request.json().catch(() => null);
  return db.transaction(async tx => {
    // Serializar por espacio y volver a leer los permisos después de obtener el bloqueo.
    await tx.select({ id: workspaces.id }).from(workspaces)
      .where(and(eq(workspaces.id, id), isNull(workspaces.deletedAt))).for('update');
    const access = await authorizeWorkspace(auth.user, id, 'admin', tx);
    if (!access.authenticated) return access.response;
    const members = await tx.select().from(workspaceMembers).where(eq(workspaceMembers.workspaceId, id));
    const roles = members.map(m => m.role);
    if (remove) {
      const memberId = request.nextUrl.searchParams.get('memberId');
      if (!memberId) return error(400, 'ID de miembro requerido');
      const member = members.find(m => m.id === memberId);
      if (!member) return error(404, 'Miembro no encontrado');
      const blocked = protectOwner(access.role, member.role, undefined, roles);
      if (blocked) return blocked;
      await tx.delete(workspaceMembers).where(eq(workspaceMembers.id, member.id));
      return NextResponse.json({ ok: true });
    }

    const input = invitation.safeParse(body);
    if (!input.success) return error(400, 'Correo electrónico o rol no válido');
    const { email, role } = input.data;
    const [existing] = await tx.select({ id: users.id }).from(users).where(eq(users.email, email));
    const member = members.find(m => m.userId === existing?.id);
    const blocked = protectOwner(access.role, member?.role, role, roles);
    if (blocked) return blocked;
    if (member) {
      const [updated] = await tx.update(workspaceMembers).set({ role })
        .where(eq(workspaceMembers.id, member.id)).returning();
      return NextResponse.json({ ok: true, member: updated, updated: true });
    }

    if (!existing) {
      await tx.insert(users).values({ email, name: email.split('@')[0], role: 'member' }).onConflictDoNothing();
    }
    const user = existing ?? (await tx.select({ id: users.id }).from(users).where(eq(users.email, email)))[0];
    const [created] = await tx.insert(workspaceMembers)
      .values({ workspaceId: id, userId: user.id, role }).returning();
    return NextResponse.json({ ok: true, member: created });
  });
}

export function POST(request: NextRequest, context: Context) {
  return changeMember(request, context, false);
}

export function DELETE(request: NextRequest, context: Context) {
  return changeMember(request, context, true);
}
