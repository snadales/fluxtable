import { NextResponse } from 'next/server';
import { sql } from 'drizzle-orm';
import { db } from '@/db';
import { tables } from '@/db/schema';
import { tableAccess } from './database-access';
import { isRelationName, localRelation } from '@/lib/bi/analytics/query-policy';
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

type StoredQuery = { sourceType?: unknown; queryConfigJson?: unknown };

/**
 * La consulta que se guarda en una tarjeta no puede apuntar a una tabla que el autor no puede leer.
 * Un origen SQL solo lo define un superadmin (#191); quien edita la tarjeta puede reenviarlo igual.
 */
export async function denyCardQuery(
  user: NonNullable<AuthContext['user']>,
  sourceType: unknown,
  queryConfig: unknown,
  current?: StoredQuery
): Promise<NextResponse | null> {
  const table = (queryConfig as { tableOrView?: unknown } | null)?.tableOrView;
  const source = sourceType || 'local_baserow';
  if (table !== undefined && table !== null && table !== '' && !isRelationName(table)) {
    const unchanged = current !== undefined && (current.sourceType || 'local_baserow') === source
      && (current.queryConfigJson as { tableOrView?: unknown } | null)?.tableOrView === table;
    const isSuperadmin = !user.isApiToken && user.role === 'superadmin';
    return unchanged || isSuperadmin ? null : NextResponse.json(
      { error: 'FORBIDDEN', message: 'Solo un superadmin puede definir el origen SQL de una tarjeta' }, { status: 403 });
  }
  if (source !== 'local_baserow' || typeof table !== 'string') return null;
  const relation = localRelation(table);
  return relation ? denyRelation(user, relation) : null;
}
