import { gridViewConfig, type GridViewConfig } from './grid-view-config';

type Filters = GridViewConfig['filters'];
export const fitsLink = (value: string) => new TextEncoder().encode(value).length <= 2048;

export function readFilters(raw: string | null): Filters | null | undefined {
  if (raw === null) return undefined;
  if (!fitsLink(raw)) return null;
  try {
    const result = gridViewConfig.shape.filters.safeParse(JSON.parse(raw));
    return result.success ? result.data : null;
  } catch {
    return null;
  }
}

export function gridPath(table: string, view: string, row: string | undefined,
  search: string, filters: Filters, saved: Filters = []) {
  const query = new URLSearchParams();
  if (row) query.set('r', row);
  if (search) query.set('q', search);
  const raw = JSON.stringify(filters);
  if (raw !== JSON.stringify(saved) && fitsLink(raw)) query.set('f', raw);
  return `/t/${encodeURIComponent(table)}/v/${encodeURIComponent(view)}` + (query.size ? '?' + query : '');
}
