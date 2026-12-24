import { createHash } from 'node:crypto';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { db, schema } from '@/db';
import { BiViewsGenerator as Views } from '@/lib/bi/generators/views-generator';
import { BiQueryBuilder } from '@/lib/bi/analytics/query-builder';
import { bindQuery, localRelation, validQueryStructure } from '@/lib/bi/analytics/query-policy';
import { sensitive } from './view';
import { labelValue, optionLabels } from '@/lib/bi/option-labels';

const { biCards, tables, bases, fields } = schema;
const maxRows = 500;
const column = z.string().min(1).max(63).regex(/^[^"\\\x00$]+$/);
const scalar = z.union([z.string(), z.number(), z.boolean()]);
const aggregation = z.enum(['count', 'sum', 'avg', 'min', 'max', 'p50', 'p90', 'stddev']);
const filter = z.object({
  field: column,
  operator: z.enum(['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'like', 'in', 'nin', 'between']),
  value: z.union([scalar, z.array(scalar).min(1).max(500)]),
}).strict().refine(f => {
  if (f.operator === 'between') return Array.isArray(f.value) && f.value.length === 2;
  return Array.isArray(f.value) === ['in', 'nin'].includes(f.operator);
});

// Solo la gramática que entiende el generador. Un filtro ignorado ampliaría el resultado.
const query = z.object({
  tableOrView: z.string(),
  dimensions: z.array(z.object({
    field: column, alias: column.optional(),
    dateTrunc: z.enum(['day', 'week', 'month', 'quarter', 'year']).optional(),
  }).strict()).max(20).default([]),
  metrics: z.array(z.object({
    field: z.string().optional(), aggregation, alias: column.optional(),
    timeIntelligence: z.enum(['none', 'mom', 'yoy', 'ytd', 'rolling_7d', 'rolling_30d']).optional(),
  }).strict()).max(20).default([]),
  metricColumn: column.optional(), aggregation: aggregation.optional(),
  filters: z.array(filter).max(50).default([]),
  dateRange: z.object({
    field: column, startDate: z.string().optional(), endDate: z.string().optional(),
    preset: z.enum(['all', 'today', 'yesterday', 'last_7_days', 'last_30_days', 'this_month', 'last_month', 'this_year', 'custom']),
  }).strict().refine(d => d.preset !== 'custom' || d.startDate || d.endDate).optional(),
  sort: z.array(z.object({ field: column, direction: z.enum(['asc', 'desc']) }).strict()).max(20).optional(),
  limit: z.number().int().positive().optional(), offset: z.number().int().nonnegative().optional(),
}).strict();

const staticData = z.object({
  columns: z.array(column).min(1).max(40), data: z.array(z.record(z.string(), z.unknown())),
});
type Card = typeof biCards.$inferSelect;

function staticSource(card: Card) {
  const visual = card.visualConfigJson;
  if (card.chartType === 'kpi' && scalar.safeParse(visual.displayValue).success) {
    return { table: 'Indicador fijo', data: { columns: ['Valor'], rows: [[visual.displayValue]], truncated: false } };
  }
  const parsed = staticData.safeParse(visual.staticData);
  if (!parsed.success) return null;
  const { columns, data } = parsed.data;
  const rows = data.slice(0, maxRows).map(row => columns.map(key => {
    const value = row[key];
    return scalar.safeParse(value).success ? value : null;
  }));
  return { table: 'Datos fijos', data: { columns, rows, truncated: data.length > maxRows } };
}

async function sources(workspaceId: string) {
  const local = await db.select({ id: tables.id, name: tables.name }).from(tables)
    .innerJoin(bases, eq(tables.baseId, bases.id))
    .where(and(eq(bases.workspaceId, workspaceId), isNull(bases.deletedAt), isNull(tables.deletedAt)));
  const byName = new Map<string, typeof local[number] | null>();
  for (const table of local) {
    const name = Views.viewName(table.id, table.name);
    byName.set(name, byName.has(name) ? null : table);
  }
  const cache = new Map<string, Promise<(typeof fields.$inferSelect)[]>>();

  return async (card: Card) => {
    if (card.sourceType !== 'local_baserow' || card.chartType === 'markdown' ||
        !card.visualConfigJson || typeof card.visualConfigJson !== 'object' || 'rawSql' in card.visualConfigJson) return null;
    const raw = card.queryConfigJson;
    if (z.object({}).strict().safeParse(raw).success) return staticSource(card);
    if (card.visualConfigJson.staticData || card.visualConfigJson.displayValue) return null;
    const parsed = query.safeParse(raw);
    if (!parsed.success) return null;
    const config = parsed.data;
    for (const metric of config.metrics) {
      if (metric.aggregation === 'count' && (!metric.field || metric.field === '*')) delete metric.field;
      else if (!metric.field || metric.field === '*') return null;
    }
    if (!validQueryStructure(config)) return null;
    const relation = localRelation(config.tableOrView);
    if (relation?.namespace !== 'bi_views') return null;
    const table = byName.get(relation.name);
    if (!table) return null;
    if (!cache.has(table.id)) cache.set(table.id, db.select().from(fields)
      .where(and(eq(fields.tableId, table.id), isNull(fields.deletedAt))).orderBy(asc(fields.id)).execute());
    const available = await cache.get(table.id)!;
    const required = new Set([
      ...config.dimensions.map(d => d.field), ...config.metrics.map(m => m.field),
      ...config.filters.map(f => f.field), config.metricColumn, config.dateRange?.field,
    ].filter((key): key is string => !!key));
    const selected = available.filter(f => required.has(Views.sanitizeIdentifier(f.name)));
    if (selected.some(f => sensitive(f) || ['attachment', 'file', 'json', 'relation', 'link_row'].includes(f.type))) return null;
    const names = new Set(selected.map(f => Views.sanitizeIdentifier(f.name)));
    if (names.size !== selected.length) return null;
    for (const key of required) {
      if (!names.has(key) && !['row_order', 'row_created_at', 'row_updated_at'].includes(key)) return null;
    }

    // Reconstruir desde UUID y campos actuales evita leer vistas obsoletas o de otro workspace.
    const { selectSql } = Views.generateViewSql(table.id, table.name, selected);
    const built = BiQueryBuilder.buildQuery({
      ...config, tableOrView: '(' + selectSql + ') AS public_source',
      limit: Math.min(config.limit ?? maxRows + 1, maxRows + 1),
    });
    return { table: table.name, built, labels: optionLabels(selected, config, n => Views.sanitizeIdentifier(n)) };
  };
}

export async function dashboardCards(dashboard: { id: string; workspaceId: string }, ids?: string[]) {
  const cards = await db.select().from(biCards)
    .where(and(eq(biCards.dashboardId, dashboard.id), ids && inArray(biCards.id, ids)))
    .orderBy(asc(biCards.order), asc(biCards.id));
  const resolve = await sources(dashboard.workspaceId);
  const allowed = [];
  for (const card of cards) {
    const resolved = await resolve(card);
    if (!resolved) continue;
    // Las etiquetas quedan fuera de la revisión para no invalidar los enlaces ya publicados.
    const { labels, ...source } = { labels: undefined, ...resolved };
    const { id, name, chartType } = card;
    const revision = createHash('sha256').update(JSON.stringify([id, name, chartType, source])).digest('hex');
    allowed.push({ id, name, chartType, revision, source, labels });
  }
  return { allowed, excluded: cards.length - allowed.length };
}

export async function cardData(card: Awaited<ReturnType<typeof dashboardCards>>['allowed'][number]) {
  const source = card.source;
  if ('data' in source) return source.data;
  const { sql, params } = source.built;
  const { rows } = await db.execute(bindQuery(sql, params));
  const columns = Object.keys(rows[0] ?? {});
  return { columns, 
    rows: rows.slice(0, maxRows).map(row => columns.map(key => labelValue(card.labels?.[key], row[key]))), truncated: rows.length > maxRows };
}
