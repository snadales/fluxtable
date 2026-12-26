import { getTableName, sql } from 'drizzle-orm';
import { z } from 'zod';
import * as schema from '@/db/schema';

// La API estructurada acepta identificadores, nunca expresiones SQL. Las columnas van
// entre comillas dobles en el generador y los valores de filtros viajan como parámetros.
// `$` es válido en un nombre («Venta ($ CLP)»); `$1` no, porque se confundiría con un parámetro.
const column = z.string().min(1).regex(/^(?!.*\$\d)[^"\\\x00]+$/s);
const relation = z.string().regex(/^(?:"[a-z_][a-z0-9_]*"|[a-z_][a-z0-9_]*)(?:\.(?:"[a-z_][a-z0-9_]*"|[a-z_][a-z0-9_]*))?$/i);
const projection = z.object({ field: column.optional(), alias: column.optional() });
const structure = z.object({
  tableOrView: relation,
  dimensions: z.array(projection.extend({
    field: column, dateTrunc: z.enum(['day', 'week', 'month', 'quarter', 'year']).optional(),
  })).optional(),
  metrics: z.array(projection).optional(),
  metricColumn: column.optional(),
  sort: z.array(z.object({ field: column, direction: z.enum(['asc', 'desc', 'ASC', 'DESC']) })).optional(),
  filters: z.array(z.object({ field: column.optional(), column: column.optional() })).optional(),
  dateRange: z.object({ field: column }).nullish(),
});

const internal = new Set([...Object.values(schema).map(t => getTableName(t)), 'webhook_deliveries']);

export function validQueryStructure(value: unknown) {
  return structure.safeParse(value).success;
}

/** ¿Es el nombre de una tabla o vista, y no una expresión SQL? */
export function isRelationName(value: unknown): boolean {
  return relation.safeParse(value).success;
}

/** Igual que `validQueryStructure`, para una consulta cuyo origen es una subconsulta ya comprobada. */
export function validSubqueryStructure(value: unknown) {
  return structure.omit({ tableOrView: true }).safeParse(value).success;
}

/**
 * Forma exigida para guardar la consulta de una tarjeta (#191): un objeto JSON con los campos del tipo
 * correcto. Sin origen (`{}`) es válida: tarjetas de texto o con datos fijos.
 */
const cardQuery = structure.extend({ tableOrView: z.string().nullish() });

export function validCardQuery(value: unknown): value is { tableOrView?: string | null } {
  return typeof value === 'object' && value !== null && !Array.isArray(value) && cardQuery.safeParse(value).success;
}

export function localRelation(value: string) {
  const parts = value.toLowerCase().replaceAll('"', '').split('.');
  const name = parts.pop()!;
  const namespace = parts[0] || 'public';
  if (name.length > 63) return null;
  if (namespace !== 'public' && namespace !== 'bi_views') return null;
  if (internal.has(name) || name.startsWith('pg_') || name.startsWith('__')) return null;
  return { namespace, name };
}

export function bindQuery(statement: string, params: unknown[]) {
  if (!params.length) return sql.raw(statement);
  return sql.join(statement.split(/\$(\d+)/g).map((part, index) =>
    index % 2 === 0 ? sql.raw(part) : sql.param(params[Number(part) - 1])
  ));
}
