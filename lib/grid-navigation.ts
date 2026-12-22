import { z } from 'zod';
import { conditions, filterGroup, type GridViewConfig } from './grid-view-config';

type Filters = GridViewConfig['filters'];
export const fitsLink = (value: string) => new TextEncoder().encode(value).length <= 2048;

export function readFilters(raw: string | null): Filters | null | undefined {
  if (raw === null) return undefined;
  if (!fitsLink(raw)) return null;
  try {
    const data = JSON.parse(raw);
    if (Array.isArray(data)) return { op: 'and', conditions: conditions.parse(data) };
    const { op, conditions: parsed } = filterGroup.extend({ v: z.literal(1) }).parse(data);
    return { op, conditions: parsed };
  } catch {
    return null;
  }
}

export function gridPath(table: string, view: string, row: string | undefined,
  search: string, filters: Filters, saved: Filters = { op: 'and', conditions: [] }, savedSearch = '') {
  const query = new URLSearchParams();
  if (row) query.set('r', row);
  if (search !== savedSearch) query.set('q', search);
  const raw = JSON.stringify({ v: 1, ...filters });
  if (JSON.stringify(filters) !== JSON.stringify(saved) && fitsLink(raw)) query.set('f', raw);
  return `/t/${encodeURIComponent(table)}/v/${encodeURIComponent(view)}` + (query.size ? '?' + query : '');
}
