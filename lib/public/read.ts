import { resolveRelations } from './relations';
import { createHash } from 'node:crypto';
import { and, asc, eq, inArray, isNull, sql, type SQL } from 'drizzle-orm';
import { db, schema } from '@/db';
import { attachmentOrigin } from './origin';
import { publicAttachmentUrl, validAttachmentUrl } from '@/lib/storage/attachment-url';
import { queryGrid } from '@/lib/grid-query';
import { evaluateFormula } from '@/lib/formula';
import { isUuid } from '@/lib/auth/database-access';
import { activeViewLink, linkSettings, viewDefinition, type Field } from './view';

const { publicLinks: links, tables, bases, workspaces, views, records, recordAttachments: attachments } = schema;
const maxRows = 5000;
const limit = 120;
const missing = { status: 404 } as const;

// Una sola ventana por enlace, compartida entre procesos, página, API y descargas.
async function acquire(identifier: SQL) {
  const reset = sql`${links.windowStart} <= clock_timestamp() - interval '1 minute'`;
  const [link] = await db.update(links).set({
    windowStart: sql`case when ${reset} then clock_timestamp() else ${links.windowStart} end`,
    windowHits: sql`case when ${reset} then 1 else least(${links.windowHits} + 1, ${limit + 1}) end`,
    lastUsedAt: sql`clock_timestamp()`,
    hits: sql`${links.hits} + 1`,
  }).where(and(identifier, activeViewLink())).returning();
  if (!link) return missing;
  if (link.windowHits > limit) return { status: 429 } as const;
  const options = linkSettings.safeParse(link.settings);
  if (!options.success) return missing;
  const [view] = await db.select({ name: views.name, tableId: views.tableId, config: views.config, workspaceId: bases.workspaceId })
    .from(views).innerJoin(tables, eq(views.tableId, tables.id))
    .innerJoin(bases, eq(tables.baseId, bases.id))
    .innerJoin(workspaces, eq(bases.workspaceId, workspaces.id))
    .where(and(eq(views.id, link.resourceId), eq(views.scope, 'shared'),
      isNull(tables.deletedAt), isNull(bases.deletedAt), isNull(workspaces.deletedAt)));
  if (!view) return missing;
  const definition = await viewDefinition(view);
  if (!definition) return missing;
  const settings = options.data;
  const allowed = new Set(settings.fieldIds);
  const filesEnabled = settings.allowAttachments && !!attachmentOrigin();
  const visible = definition.visible.filter(f => allowed.has(f.id) &&
    (f.type !== 'attachment' || filesEnabled));
  if (!visible.length) return missing;
  return { status: 200, link, settings, view, ...definition, visible } as const;
}

type Access = Extract<Awaited<ReturnType<typeof acquire>>, { status: 200 }>;
export type PublicFile = { name: string; url: string };
export type Cell = string | PublicFile[];

function display(field: Field, value: unknown): string {
  if (Array.isArray(value)) return value.map(v => display(field, v)).filter(Boolean).join(', ');
  if (value === null || value === undefined || value === '') return '';
  if (typeof value === 'object') {
    // Solo etiquetas y resultados materializados. Nunca propagar metadatos ni registros anidados.
    const { label, value: result } = value as Record<string, unknown>;
    const text = label ?? result;
    return ['relation', 'lookup', 'rollup', 'select', 'multiselect'].includes(field.type)
      && (typeof text === 'string' || typeof text === 'number') ? display(field, text) : '';
  }
  if (['relation', 'lookup'].includes(field.type) && isUuid(value)) return '';
  if (field.type === 'select' || field.type === 'multiselect') {
    const choices = field.options.options;
    const option = Array.isArray(choices) && choices.find(c => c?.id === value);
    if (typeof option?.value === 'string') return option.value;
  }
  if (field.type === 'number' && field.options.format === 'percent') return String(value) + ' %';
  return typeof value === 'boolean' ? (value ? 'Sí' : 'No') : String(value);
}

export function cellText(cell: Cell) {
  return typeof cell === 'string' ? cell : cell.map(f => f.name).join(', ');
}

async function filesFor(access: Access, rowIds: string[]) {
  const files = new Map<string, PublicFile[]>();
  const origin = attachmentOrigin();
  const fieldIds = access.visible.filter(f => f.type === 'attachment').map(f => f.id);
  if (!origin || !fieldIds.length || !rowIds.length) return files;
  const metadata = await db.select({
    id: attachments.id, recordId: attachments.recordId, fieldId: attachments.fieldId, name: attachments.filename,
  }).from(attachments).where(and(inArray(attachments.fieldId, fieldIds), inArray(attachments.recordId, rowIds)))
    .orderBy(asc(attachments.id));
  for (const file of metadata) {
    const key = file.recordId + ':' + file.fieldId;
    const group = files.get(key) ?? [];
    group.push({ name: file.name, url: publicAttachmentUrl(file, access.link, origin) });
    files.set(key, group);
  }
  return files;
}

async function project(access: Access, q: string, recordId?: string) {
  const { view, all, visible, config } = access;
  const source = await db.select({ id: records.id, data: records.data }).from(records)
    .where(and(eq(records.tableId, view.tableId), isNull(records.deletedAt), recordId ? eq(records.id, recordId) : undefined))
    .orderBy(asc(records.order), asc(records.id)).limit(maxRows + 1);
  const filtered = queryGrid(source.slice(0, maxRows), all, config.filters, config.sorts, '');
  await resolveRelations(filtered, visible, view.workspaceId);
  const files = await filesFor(access, filtered.map(r => r.id));
  const searches = [config.search, q].filter((s): s is string => !!s?.trim()).map(s => s.toLowerCase());
  const names = Object.fromEntries(visible.map(f => [f.name, f.id]));
  const rows = filtered.map(({ id, data }) => {
    const cells = visible.map((field): Cell => {
      if (field.type === 'attachment') return files.get(id + ':' + field.id) ?? [];
      if (field.type === 'formula' && typeof field.options.formulaExpression === 'string') {
        const inputs = Object.fromEntries(visible.filter(f => f.type !== 'attachment').map(f => [f.id, data[f.id]]));
        return display(field, evaluateFormula(field.options.formulaExpression, inputs, names).value);
      }
      return display(field, data[field.id]);
    });
    return { id, cells };
  }).filter(({ cells }) => searches.every(term => cells.some(c => cellText(c).toLowerCase().includes(term))));
  return { rows, truncated: source.length > maxRows };
}

export async function readView(token: string, q = '', csv = false) {
  if (!/^[\w-]{43}$/.test(token)) return missing;
  const digest = createHash('sha256').update(token).digest('hex');
  const access = await acquire(eq(links.tokenHash, digest));
  if (access.status !== 200) return access;
  const { settings, view, visible, link } = access;
  if (csv && !settings.allowExport) return missing;
  if (q.length > 2000 || (q && !settings.showSearch)) return { status: 400 } as const;
  const { rows, truncated } = await project(access, q);
  const current = and(activeViewLink(), eq(links.tokenHash, link.tokenHash));
  const [valid] = csv
    ? await db.update(links).set({ csvDownloads: sql`${links.csvDownloads} + 1` }).where(current).returning({ id: links.id })
    : await db.select({ id: links.id }).from(links).where(current);
  if (!valid) return missing;
  return { status: 200, data: {
    name: view.name, columns: visible.map(f => f.name), rows: rows.map(r => r.cells), truncated,
    allowExport: settings.allowExport, showSearch: settings.showSearch,
  } } as const;
}

export function asCsv(data: { columns: string[]; rows: Cell[][] }) {
  function quote(value: Cell) {
    const text = cellText(value);
    const prefix = /^[\s\u0000-\u001f]*[=+@\-＝＋＠－]|^[\t\r\n]/u.test(text) ? "'" : '';
    return '"' + prefix + text.replaceAll('"', '""') + '"';
  }
  return '\ufeff' + [data.columns, ...data.rows].map(row => row.map(quote).join(',')).join('\r\n') + '\r\n';
}

export async function resolveFile(id: string, params: URLSearchParams) {
  const linkId = params.get('link');
  if (!isUuid(id) || !isUuid(linkId) || params.getAll('link').length !== 1) return missing;
  const access = await acquire(eq(links.id, linkId));
  if (access.status !== 200) return access;
  const [file] = await db.select().from(attachments).where(eq(attachments.id, id));
  if (!file || !validAttachmentUrl(file, params, access.link.tokenHash) ||
      !access.visible.some(f => f.id === file.fieldId && f.type === 'attachment')) return missing;
  // Incluso una firma intacta pierde validez al cambiar los filtros o la búsqueda guardada.
  const { rows } = await project(access, '', file.recordId);
  if (!rows.length) return missing;
  return { status: 200, file, link: access.link } as const;
}

export async function countDownload(link: Access['link']) {
  const [current] = await db.update(links).set({ attachmentDownloads: sql`${links.attachmentDownloads} + 1` })
    .where(and(activeViewLink(), eq(links.tokenHash, link.tokenHash))).returning({ id: links.id });
  return !!current;
}
