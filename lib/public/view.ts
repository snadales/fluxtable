import { and, asc, eq, gt, isNull, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db, schema } from '@/db';
import { emptyConfig, gridViewConfig, normalizeConfig } from '@/lib/grid-view-config';
import { mapViewFields } from '@/lib/grid-query';

const { publicLinks: links, fields } = schema;
export const switches = z.object({
  allowExport: z.boolean(), allowAttachments: z.boolean(), showSearch: z.boolean(),
});
export const linkSettings = switches.extend({
  fieldIds: z.array(z.string().uuid()).min(1).max(1000),
}).strict();

export const activeViewLink = () => and(eq(links.kind, 'view'), isNull(links.revokedAt),
  or(isNull(links.expiresAt), gt(links.expiresAt, sql`clock_timestamp()`)));

export const publicHeaders = {
  'Cache-Control': 'private, no-store',
  'X-Robots-Tag': 'noindex, nofollow',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
};

export type Field = typeof fields.$inferSelect;
export function sensitive(field: Field) {
  return Boolean(field.options.sensitive || field.options.isSensitive || field.options.private);
}

// Compatibilidad con nombres v0. Una condición huérfana nunca debe ampliar el conjunto publicado.
export async function viewDefinition(view: { tableId: string; config: Record<string, unknown> }) {
  const parsed = gridViewConfig.safeParse(view.config);
  if (!parsed.success && (!view.config || typeof view.config !== 'object' || Array.isArray(view.config) || Object.keys(view.config).length)) return null;
  const all = await db.select().from(fields)
    .where(and(eq(fields.tableId, view.tableId), isNull(fields.deletedAt)))
    .orderBy(asc(fields.order), asc(fields.id));
  const raw = parsed.success ? normalizeConfig(parsed.data) : emptyConfig;
  const ids = new Set(all.map(f => f.id));
  const config = mapViewFields(raw, all.filter(f => !ids.has(f.name)).map(f => ({
    id: f.name, fieldId: f.id, type: f.type,
  })), true);
  if (config.filters.conditions.some(c => !ids.has(c.fieldId))) return null;
  const hidden = new Set([...raw.hiddenFieldIds, ...config.hiddenFieldIds]);
  const order = new Map(config.fieldOrder.map((id, index) => [id, index]));
  const visible = all.filter(f => !sensitive(f) && !hidden.has(f.id) && !hidden.has(f.name))
    .sort((a, b) => (order.get(a.id) ?? order.size) - (order.get(b.id) ?? order.size));
  return { all, config, visible };
}
