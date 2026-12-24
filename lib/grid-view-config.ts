import { z } from 'zod';

const field = z.string().trim().min(1).max(200);
const identifier = z.string().min(1).max(200);
export const conditions = z.array(z.object({
  id: identifier,
  fieldId: field,
  operator: z.enum(['equal', 'not_equal', 'contains', 'not_contains', 'greater', 'less', 'empty', 'not_empty']),
  value: z.string().max(2000),
})).max(100);
export const filterGroup = z.object({ op: z.enum(['and', 'or']), conditions }).strict();
const legacy = z.object({
  filters: conditions,
  sorts: z.array(z.object({
    id: identifier,
    fieldId: field,
    direction: z.enum(['asc', 'desc']),
  })).max(100),
  hiddenFieldIds: z.array(field).max(1000),
}).strict();

const versionOne = legacy.extend({
  v: z.literal(1),
  filters: filterGroup,
  fieldOrder: z.array(field).max(1000).default([]),
  fieldWidths: z.record(field, z.number().int().min(40).max(2000))
    .refine(widths => Object.keys(widths).length <= 1000).default({}),
  groupByFieldId: field.nullable().default(null),
  rowHeight: z.enum(['compact', 'medium', 'tall']).default('medium'),
  zebra: z.boolean().default(false),
  conditionalFormatting: z.array(z.literal('default')).max(1).default(['default']),
  search: z.string().max(2000).nullable().default(null),
  kanban: z.object({ stackFieldId: field.nullable() }).default({ stackFieldId: null }),
  calendar: z.object({ dateFieldId: field.nullable() }).default({ dateFieldId: null }),
});

export const gridViewConfig = z.union([versionOne, legacy]);
export type GridViewConfig = z.infer<typeof versionOne>;
export const emptyConfig = versionOne.parse({
  v: 1, filters: { op: 'and', conditions: [] }, sorts: [], hiddenFieldIds: [],
});

export function normalizeConfig(config: z.infer<typeof gridViewConfig>): GridViewConfig {
  return 'v' in config ? config : {
    ...emptyConfig, ...config, filters: { op: 'and', conditions: config.filters },
  };
}

export const viewName = z.string().trim().min(1).max(100);
export const viewScope = z.enum(['shared', 'personal']);
const viewType = z.enum(['grid', 'calendar', 'kanban', 'form']);
export const gridViewInput = z.object({
  name: viewName,
  config: gridViewConfig,
  scope: viewScope.default('shared'),
  type: viewType.default('grid'),
}).strict();

export const viewPatch = gridViewInput.omit({ scope: true }).partial().extend({
  // Zod 4 aplica los valores por omisión también en parciales: un PATCH sin tipo no debe cambiarlo.
  type: viewType.optional(),
  isDefault: z.literal(true).optional(),
  isLocked: z.boolean().optional(),
  updatedAt: z.string().datetime().optional(),
}).strict().refine(body => Object.keys(body).some(k => k !== 'updatedAt'));

export interface SavedGridView {
  id: string;
  name: string;
  scope: z.infer<typeof viewScope>;
  type: z.infer<typeof gridViewInput>['type'];
  isDefault: boolean;
  isLocked: boolean;
  updatedAt: string;
  editorName: string | null;
  invalidConfig?: boolean;
  config: GridViewConfig;
}
