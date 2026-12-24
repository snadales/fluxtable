import { requireSuperadmin } from '@/lib/auth/auth-guard';
import { NextRequest, NextResponse } from 'next/server';
import { db, schema } from '@/db';
import { and, count, eq, gte, isNull, sql, sum } from 'drizzle-orm';

export const dynamic = 'force-dynamic';

const DAY = 24 * 60 * 60 * 1000;
const ACTIVITY_DAYS = 30;
const santiago = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Santiago', year: 'numeric', month: '2-digit', day: '2-digit',
});

/** Los últimos `ACTIVITY_DAYS` días calendario de Chile (YYYY-MM-DD), del más antiguo al de hoy. */
function calendarDays(now: Date): string[] {
  // Mediodía UTC del día chileno: restar 24 h nunca salta ni repite un día por cambio de hora.
  const noon = Date.parse(`${santiago.format(now)}T12:00:00Z`);
  return Array.from({ length: ACTIVITY_DAYS }, (_, i) =>
    new Date(noon - (ACTIVITY_DAYS - 1 - i) * DAY).toISOString().slice(0, 10));
}

export async function GET(request: NextRequest) {
  const guard = await requireSuperadmin(request);
  if (!guard.authenticated) return guard.response;
  try {
    const { users, workspaces, workspaceMembers, bases, tables, records, recordAttachments, auditLogs } = schema;
    const now = new Date();
    const days = calendarDays(now);

    // Un elemento cuenta solo si tampoco está borrado nada de lo que lo contiene.
    const liveBase = and(isNull(bases.deletedAt), isNull(workspaces.deletedAt));
    const liveTable = and(liveBase, isNull(tables.deletedAt));
    const liveRecord = and(liveTable, isNull(records.deletedAt));

    const newSince = (ms: number) => db.select({ val: count() }).from(users)
      .where(gte(users.createdAt, new Date(now.getTime() - ms)));
    const day = sql<string>`to_char(${auditLogs.createdAt} AT TIME ZONE 'America/Santiago', 'YYYY-MM-DD')`;

    const [
      [userTotal], [new24h], [new7d], [new30d], spaces, members, moduleRows, tableRows, recordRows,
      storageRows, edits,
    ] = await Promise.all([
      db.select({ val: count() }).from(users),
      newSince(DAY), newSince(7 * DAY), newSince(30 * DAY),
      db.select().from(workspaces).where(isNull(workspaces.deletedAt)).orderBy(workspaces.name),
      db.select({ workspaceId: workspaceMembers.workspaceId, email: users.email })
        .from(workspaceMembers).innerJoin(users, eq(users.id, workspaceMembers.userId)).orderBy(users.email),
      db.select({ id: workspaces.id, val: count() }).from(bases)
        .innerJoin(workspaces, eq(workspaces.id, bases.workspaceId))
        .where(liveBase).groupBy(workspaces.id),
      db.select({ id: workspaces.id, val: count() }).from(tables)
        .innerJoin(bases, eq(bases.id, tables.baseId))
        .innerJoin(workspaces, eq(workspaces.id, bases.workspaceId))
        .where(liveTable).groupBy(workspaces.id),
      db.select({ id: workspaces.id, val: count() }).from(records)
        .innerJoin(tables, eq(tables.id, records.tableId))
        .innerJoin(bases, eq(bases.id, tables.baseId))
        .innerJoin(workspaces, eq(workspaces.id, bases.workspaceId))
        .where(liveRecord).groupBy(workspaces.id),
      db.select({ id: workspaces.id, val: sum(recordAttachments.fileSize) }).from(recordAttachments)
        .innerJoin(records, eq(records.id, recordAttachments.recordId))
        .innerJoin(tables, eq(tables.id, records.tableId))
        .innerJoin(bases, eq(bases.id, tables.baseId))
        .innerJoin(workspaces, eq(workspaces.id, bases.workspaceId))
        .where(liveRecord).groupBy(workspaces.id),
      // Un día de margen en el filtro; los días fuera del período se descartan abajo.
      // La auditoría de enlaces públicos comparte tabla y no es una edición de datos.
      db.select({ date: day, val: count() }).from(auditLogs)
        .where(and(
          gte(auditLogs.createdAt, new Date(now.getTime() - (ACTIVITY_DAYS + 1) * DAY)),
          sql`NOT coalesce(${auditLogs.changedFields} ? 'publicLink', false)`,
        ))
        .groupBy(sql`1`),
    ]);

    const byId = (rows: { id: string; val: unknown }[]) => new Map(rows.map((r) => [r.id, Number(r.val)]));
    const total = (rows: { val: unknown }[]) => rows.reduce((acc, r) => acc + Number(r.val), 0);
    const modulesBy = byId(moduleRows);
    const recordsBy = byId(recordRows);
    const storageBy = byId(storageRows);
    const editsBy = new Map(edits.map((e) => [e.date, Number(e.val)]));
    const activity = days.map((date) => ({ date, edits: editsBy.get(date) ?? 0 }));

    return NextResponse.json({
      generatedAt: now.toISOString(),
      totals: {
        users: Number(userTotal.val),
        workspaces: spaces.length,
        modules: total(moduleRows),
        tables: total(tableRows),
        records: total(recordRows),
      },
      newUsers: { last24h: Number(new24h.val), last7d: Number(new7d.val), last30d: Number(new30d.val) },
      // Vacío = sin actividad en el período.
      activity: activity.some((a) => a.edits > 0) ? activity : [],
      workspaces: spaces.map((w) => ({
        id: w.id,
        name: w.name,
        members: members.filter((m) => m.workspaceId === w.id).map((m) => m.email),
        modules: modulesBy.get(w.id) ?? 0,
        records: recordsBy.get(w.id) ?? 0,
        storageBytes: storageBy.get(w.id) ?? 0,
        createdAt: w.createdAt.toISOString(),
      })),
    });
  } catch (error) {
    console.error('Error calculando métricas de admin:', error);
    return NextResponse.json({ error: 'Error interno del servidor' }, { status: 500 });
  }
}
