import { NextRequest, NextResponse } from 'next/server';
import { db, schema } from '@/db';
import { eq, and, isNull, count } from 'drizzle-orm';
import { InvalidRowQuery, rowQuery } from '@/lib/row-query';
import { authorizeTable } from '@/lib/auth/database-access';
import { applyRecordPolicy, checkRecordValues } from '@/lib/record-policy';
import { presentRow, recordEvents } from '@/lib/record-events';
import { takeContent } from '@/lib/record-content';
import { uniqueFieldConflict } from '@/lib/unique-field-conflict';
import { buildActorLineage } from '@/lib/audit/audit-helper';

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ tableId: string }> }
) {
  try {
    const { tableId: rawTableId } = await params;
    const access = await authorizeTable(req, rawTableId);
    if (!access.authenticated) return access.response;
    const { tableId } = access;
    const searchParams = req.nextUrl.searchParams;
    const userFieldNames = searchParams.get('user_field_names') === 'true';

    // 1. Obtener la tabla y sus campos
    const tableFields = await db
      .select()
      .from(schema.fields)
      .where(and(eq(schema.fields.tableId, tableId as any), isNull(schema.fields.deletedAt)));

    const query = rowQuery(searchParams, tableFields);
    const predicate = and(eq(schema.records.tableId, tableId), isNull(schema.records.deletedAt), ...query.filters);
    const listing = db.select().from(schema.records).where(predicate).orderBy(...query.order);
    const recordsList = query.paginated
      ? await listing.limit(query.size).offset((query.page - 1) * query.size)
      : await listing;
    const total = query.paginated
      ? (await db.select({ total: count() }).from(schema.records).where(predicate))[0].total
      : recordsList.length;
    const pageUrl = (page: number) => {
      const url = new URL(req.url);
      url.searchParams.set('page', String(page));
      return url.toString();
    };

    const results = recordsList.map((row) => presentRow(row, tableFields, userFieldNames, true));

    return NextResponse.json({
      count: total,
      next: query.paginated && total > query.page * query.size ? pageUrl(query.page + 1) : null,
      previous: query.paginated && query.page > 1 ? pageUrl(query.page - 1) : null,
      results,
    });
  } catch (err: any) {
    const fieldId = uniqueFieldConflict(err);
    if (fieldId) return NextResponse.json({ error: 'UNIQUE_FIELD_CONFLICT', fieldId }, { status: 409 });
    if (err instanceof InvalidRowQuery) return NextResponse.json({ error: 'INVALID_QUERY', message: err.message }, { status: 400 });
    return NextResponse.json(
      { error: 'ERROR_DATABASE_QUERY', message: err.message },
      { status: 500 }
    );
  }
}

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ tableId: string }> }
) {
  try {
    const { tableId: rawTableId } = await params;
    const access = await authorizeTable(req, rawTableId);
    if (!access.authenticated) return access.response;
    const { tableId, actor } = access;
    const searchParams = req.nextUrl.searchParams;
    const userFieldNames = searchParams.get('user_field_names') === 'true';
    const body = await req.json();

    // Obtener campos de la tabla para mapear nombres a IDs si user_field_names es true
    const tableFields = await db
      .select()
      .from(schema.fields)
      .where(and(eq(schema.fields.tableId, tableId as any), isNull(schema.fields.deletedAt)));

    const nameToIdMap: Record<string, string> = Object.create(null);
    for (const f of tableFields) {
      nameToIdMap[f.name] = f.id;
    }

    const notes = takeContent(body, tableFields, userFieldNames);
    if (notes.denied) return notes.denied;

    const rowData: Record<string, any> = {};
    for (const [key, val] of Object.entries(notes.rest)) {
      if (key === 'id' || key === 'order') continue;
      const targetId = (Object.hasOwn(nameToIdMap, key) ? nameToIdMap[key] : key);
      rowData[targetId] = val;
    }

    const denied = checkRecordValues(tableId, tableFields, rowData) ??
      applyRecordPolicy(tableFields, actor, rowData);
    if (denied) return denied;

    // Resolver actor y trazabilidad
    const actorLineage = buildActorLineage({}, 'create', actor);

    const created = await db.transaction(async (tx) => {
      const [row] = await tx.insert(schema.records).values({
        tableId, version: 1, data: rowData, content: notes.content,
        createdBy: `${actor.agentClient}:${actor.actorName}`,
        updatedBy: `${actor.agentClient}:${actor.actorName}`,
        actorLineage,
      }).returning();
      await recordEvents(tx, access, 'rows.created', [{ after: row }], tableFields, userFieldNames);
      return row;
    });

    return NextResponse.json(presentRow(created, tableFields, userFieldNames, true), { status: 201 });
  } catch (err: any) {
    const fieldId = uniqueFieldConflict(err);
    if (fieldId) return NextResponse.json({ error: 'UNIQUE_FIELD_CONFLICT', fieldId }, { status: 409 });
    return NextResponse.json(
      { error: 'ERROR_RECORD_CREATION', message: err.message },
      { status: 500 }
    );
  }
}
