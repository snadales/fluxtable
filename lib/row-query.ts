import { asc, desc, sql, type SQL } from 'drizzle-orm';
import { schema } from '@/db';
import { z } from 'zod';

type Field = typeof schema.fields.$inferSelect;
const Filter = z.object({
  field: z.string().min(1),
  op: z.enum(['eq', 'neq', 'lt', 'lte', 'gt', 'gte']),
  value: z.union([z.string(), z.number(), z.boolean(), z.null()]),
}).strict();
const operators = {
  eq: sql`=`, neq: sql`IS DISTINCT FROM`, lt: sql`<`, lte: sql`<=`, gt: sql`>`, gte: sql`>=`,
};

export class InvalidRowQuery extends Error {}

function positiveInt(raw: string | null, fallback: number, max: number) {
  if (raw === null) return fallback;
  const value = Number(raw);
  if (!/^\d+$/.test(raw) || !Number.isSafeInteger(value) || value < 1 || value > max) {
    throw new InvalidRowQuery('Página o tamaño fuera de rango');
  }
  return value;
}

export function rowQuery(params: URLSearchParams, fields: Field[]) {
  function fieldId(key: string) {
    const field = fields.find(({ id, name }) => id === key || name === key);
    if (!field) throw new InvalidRowQuery(`Campo desconocido: ${key}`);
    return field.id;
  }
  const filterParam = params.get('filter');
  const filters: SQL[] = [];
  if (filterParam !== null) {
    let value: unknown;
    try { value = JSON.parse(filterParam); } catch { throw new InvalidRowQuery('filter debe ser JSON'); }
    const result = Filter.array().max(25).safeParse(value);
    if (!result.success) throw new InvalidRowQuery('filter debe ser una lista de hasta 25 comparaciones');
    for (const { field, op, value } of result.data) {
      filters.push(sql`(${schema.records.data} -> ${fieldId(field)}::text) ${operators[op]} ${JSON.stringify(value)}::jsonb`);
    }
  }

  const orderParam = params.get('order_by');
  const order: SQL[] = [];
  if (orderParam !== null) {
    const keys = orderParam.split(',');
    if (keys.length > 8) throw new InvalidRowQuery('order_by admite hasta 8 campos');
    for (const item of keys) {
      const key = item.startsWith('-') ? item.slice(1) : item;
      const column = sql`(${schema.records.data} -> ${fieldId(key)}::text)`;
      order.push(item.startsWith('-') ? desc(column) : asc(column));
    }
  }
  order.push(asc(schema.records.order), asc(schema.records.id));

  // Los clientes anteriores reciben el listado completo si no solicitan paginación.
  const paginated = params.has('size') || params.has('page');
  const size = positiveInt(params.get('size'), 100, 500);
  const page = positiveInt(params.get('page'), 1, 10_000_000);
  return { filters, order, size, page, paginated };
}
