import { NextResponse } from 'next/server';
import { sql } from 'drizzle-orm';
import { db } from '@/db';
import { biCards, tables } from '@/db/schema';
import { tableAccess } from './database-access';
import { isRelationName, localRelation, validCardQuery } from '@/lib/bi/analytics/query-policy';
import { parseStoredSubquery } from '@/lib/bi/analytics/stored-subquery';
import { subqueryWithinWorkspace, viewsWithinWorkspace } from '@/lib/bi/analytics/stored-subquery-runner';
import type { AuthContext } from './auth-guard';

/**
 * Exige lectura sobre la tabla detrás de una vista `bi_views`. Devuelve la respuesta de rechazo o
 * `null` si puede consultarla. Las vistas llevan los ocho primeros dígitos del UUID de la tabla.
 */
export async function denyRelation(
  user: NonNullable<AuthContext['user']>,
  relation: { namespace: string; name: string }
): Promise<NextResponse | null> {
  if (relation.namespace !== 'bi_views') return null;
  if (!user.isApiToken && user.role === 'superadmin') return null;
  const prefix = /^tbl_.+_([a-f0-9]{8})$/.exec(relation.name)?.[1];
  if (!prefix) return NextResponse.json({ error: 'FORBIDDEN' }, { status: 403 });
  const matches = await db.select({ id: tables.id }).from(tables)
    .where(sql`left(${tables.id}::text, 8) = ${prefix}`).limit(2);
  if (matches.length !== 1) return NextResponse.json({ error: 'NOT_FOUND' }, { status: 404 });
  const access = await tableAccess(user, matches[0].id, 'viewer');
  return access.authenticated ? null : access.response;
}

const badRequest = (message: string) => NextResponse.json({ error: 'BAD_REQUEST', message }, { status: 400 });
const denied = (message: string) => NextResponse.json({ error: 'FORBIDDEN', message }, { status: 403 });

/** ¿La tarjeta lee una vista de reportes de su propio workspace? */
export async function cardRelationInWorkspace(relation: ReturnType<typeof localRelation>, workspaceId?: string) {
  return !!workspaceId && relation?.namespace === 'bi_views' && viewsWithinWorkspace([relation.name], workspaceId);
}

/**
 * Comprueba la consulta que se va a guardar en una tarjeta: forma correcta, datos del workspace del
 * dashboard y visibles para el autor. Un origen SQL solo lo define un superadmin (#191); quien edita la
 * tarjeta puede reenviarlo igual, salvo que lo guardado no tenga la forma correcta.
 */
export async function denyCardQuery(
  user: NonNullable<AuthContext['user']>,
  sourceType: unknown,
  queryConfig: unknown,
  target: { workspaceId?: string; current?: { sourceType: string; queryConfigJson: unknown } }
): Promise<NextResponse | null> {
  const source = sourceType || 'local_baserow';
  if (!(biCards.sourceType.enumValues as readonly unknown[]).includes(source)) {
    return badRequest('sourceType no es una fuente de datos válida');
  }
  if (!validCardQuery(queryConfig)) return badRequest('queryConfigJson no tiene la forma de una consulta');
  const table = queryConfig.tableOrView;
  if (!table) return null;

  const { current, workspaceId } = target;
  const isLocal = source === 'local_baserow';
  if (!isRelationName(table)) {
    const unchanged = current !== undefined && (current.sourceType || 'local_baserow') === source
      && validCardQuery(current.queryConfigJson) && current.queryConfigJson.tableOrView === table;
    if (unchanged) return null;
    if (user.isApiToken || user.role !== 'superadmin') {
      return denied('Solo un superadmin puede definir el origen SQL de una tarjeta');
    }
    if (!isLocal) return null;
    const subquery = parseStoredSubquery(table);
    if (!subquery) return badRequest('La subconsulta usa elementos no permitidos');
    return workspaceId && await subqueryWithinWorkspace(subquery, workspaceId)
      ? null : denied('La consulta usa datos fuera del workspace del dashboard');
  }
  if (!isLocal) return null;
  const relation = localRelation(table);
  const unreadable = relation && await denyRelation(user, relation);
  if (unreadable) return unreadable;
  return await cardRelationInWorkspace(relation, workspaceId)
    ? null : denied('La consulta usa datos fuera del workspace del dashboard');
}
