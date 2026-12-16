import { z } from 'zod';

const field = z.string().trim().min(1).max(200);
const identifier = z.string().min(1).max(200);

export const gridViewConfig = z.object({
  filters: z.array(z.object({
    id: identifier,
    fieldId: field,
    operator: z.enum(['equal', 'not_equal', 'contains', 'not_contains', 'greater', 'less', 'empty', 'not_empty']),
    value: z.string().max(2000),
  })).max(100),
  sorts: z.array(z.object({
    id: identifier,
    fieldId: field,
    direction: z.enum(['asc', 'desc']),
  })).max(100),
  hiddenFieldIds: z.array(field).max(1000),
}).strict();

export const gridViewInput = z.object({
  name: z.string().trim().min(1).max(100),
  config: gridViewConfig,
}).strict();

export type GridViewConfig = z.infer<typeof gridViewConfig>;

export interface SavedGridView {
  id: string;
  name: string;
  config: GridViewConfig;
}
