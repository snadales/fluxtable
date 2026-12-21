import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/db';
import { bases, records, tables } from '@/db/schema';
import { and, eq, getTableColumns, inArray, isNotNull, isNull } from 'drizzle-orm';
import { workspaceScope } from '@/lib/auth/database-access';

export async function GET(req: NextRequest) {
  const scope = await workspaceScope(req, 'editor', req.nextUrl.searchParams.get('workspaceId') ?? undefined);
  if (!scope.authenticated) return scope.response;
  const trash = await db.select(getTableColumns(records)).from(records)
    .innerJoin(tables, eq(tables.id, records.tableId))
    .innerJoin(bases, eq(bases.id, tables.baseId))
    .where(and(isNotNull(records.deletedAt), isNull(tables.deletedAt), isNull(bases.deletedAt),
      inArray(bases.workspaceId, scope.ids)))
    .orderBy(records.deletedAt);
  return NextResponse.json({ count: trash.length, trash });
}
