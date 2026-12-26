import { eq, inArray, sql, type SQL } from 'drizzle-orm';
import { db } from '@/db';
import { bases, tables } from '@/db/schema';
import type { StoredSubquery } from './stored-subquery';

const TIMEOUT_MS = 30_000;
/** Tope de filas de una subconsulta guardada; la respuesta indica si se recortó. */
export const MAX_ROWS = 10_000;

/** Todas las vistas `bi_views` deben ser de tablas vigentes del workspace. */
export async function viewsWithinWorkspace(views: string[], workspaceId: string): Promise<boolean> {
  const prefixes = views.map((view) => /^tbl_.+_([a-f0-9]{8})$/.exec(view)?.[1]);
  if (prefixes.some((prefix) => !prefix)) return false;
  const prefix = sql<string>`left(${tables.id}::text, 8)`;
  const found = await db.select({ prefix, workspaceId: bases.workspaceId, deletedAt: tables.deletedAt, baseDeletedAt: bases.deletedAt })
    .from(tables).innerJoin(bases, eq(bases.id, tables.baseId))
    .where(inArray(prefix, prefixes as string[]));
  return prefixes.every((wanted) => {
    const matches = found.filter((row) => row.prefix === wanted);
    return matches.length === 1 && !matches[0].deletedAt && !matches[0].baseDeletedAt && matches[0].workspaceId === workspaceId;
  });
}

/** Todas las vistas de la subconsulta deben ser del workspace del dashboard, y ningún otro esquema. */
export async function subqueryWithinWorkspace(subquery: StoredSubquery, workspaceId: string): Promise<boolean> {
  if (!(await viewsWithinWorkspace(subquery.views, workspaceId))) return false;
  if (subquery.qualifiers.length === 0) return true;
  // `x.tabla` con `x` igual a un esquema leería fuera de las vistas de reportes.
  const names = sql.join(subquery.qualifiers.map((name) => sql`${name}`), sql`, `);
  const { rows } = await db.execute(sql`SELECT 1 FROM pg_catalog.pg_namespace WHERE nspname IN (${names}) LIMIT 1`);
  return rows.length === 0;
}

/**
 * Ejecuta en solo lectura, con límite de tiempo y sin `public` en la ruta de búsqueda: un nombre sin
 * esquema no puede resolver a una tabla de la aplicación.
 */
export function runStoredSubquery(statement: SQL) {
  return db.transaction(async (tx) => {
    await tx.execute(sql.raw(`SET LOCAL statement_timeout = ${TIMEOUT_MS}`));
    await tx.execute(sql.raw('SET LOCAL search_path = pg_catalog'));
    return tx.execute(statement);
  }, { accessMode: 'read only' });
}

/** Columnas que expone la subconsulta, sin leer filas. */
export async function subqueryColumns(source: string): Promise<Set<string>> {
  const result = await runStoredSubquery(sql.raw(`SELECT * FROM ${source} LIMIT 0`));
  return new Set((result.fields ?? []).map((field) => field.name));
}
