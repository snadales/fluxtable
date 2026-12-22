# 🗄️ Modelo de Datos y Esquema Drizzle ORM

Este documento define la arquitectura de almacenamiento de datos para **BaserowLite**, fundamentada en un enfoque **híbrido relacional + JSONB tipado** en PostgreSQL 16 utilizando **Drizzle ORM**.

---

## 1. Justificación del Enfoque Híbrido

Para aplicaciones tipo hoja de cálculo/base de datos no-code:
1. **Esquema Fijo (Relacional):** Estructura organizativa (`workspaces`, `bases`, `tables`, `fields`, `views`, `members`, `api_tokens`). Garantiza integridad referencial, índices eficientes y migraciones estables con Drizzle Kit.
2. **Datos Dinámicos de Filas (`records.data` en JSONB):** Permite añadir, renombrar, reordenar y eliminar campos sin ejecutar costosas operaciones DDL de bloqueo (`ALTER TABLE ... ADD COLUMN`) en PostgreSQL.
3. **Control Atómico y Concurrencia:** La columna `version` (entero) implementa bloqueo optimista. La función `jsonb_set` permite actualizar celdas individuales atómicamente.

---

## 2. Diagrama Entidad-Relación

```mermaid
erDiagram
    WORKSPACES ||--o{ WORKSPACE_MEMBERS : has
    WORKSPACES ||--o{ BASES : contains
    WORKSPACES ||--o{ API_TOKENS : authorizes
    BASES ||--o{ TABLES : contains
    TABLES ||--o{ FIELDS : defines
    TABLES ||--o{ RECORDS : stores
    TABLES ||--o{ VIEWS : configures
    RECORDS ||--o{ RECORD_ATTACHMENTS : holds
    RECORDS ||--o{ RECORD_RELATIONS : links
    RECORDS ||--o{ AUDIT_LOGS : records
```

---

## 3. Definición de Tablas en Drizzle ORM

```typescript
import { 
  pgTable, uuid, text, timestamp, integer, boolean, jsonb, index, uniqueIndex 
} from 'drizzle-orm/pg-core';

// -----------------------------------------------------------------------------
// 1. Usuarios, Sesiones y Espacios de Trabajo
// -----------------------------------------------------------------------------
export const users = pgTable('users', {
  id: uuid('id').defaultRandom().primaryKey(),
  email: text('email').notNull().unique(),
  name: text('name'),
  avatarUrl: text('avatar_url'),
  passwordHash: text('password_hash'), // null si solo usa Google OAuth
  googleId: text('google_id').unique(),
  role: text('role', { enum: ['superadmin', 'member'] }).default('member').notNull(),
  isActive: boolean('is_active').default(true).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const sessions = pgTable('sessions', {
  id: uuid('id').defaultRandom().primaryKey(),
  userId: uuid('user_id').references(() => users.id, { onDelete: 'cascade' }).notNull(),
  sessionToken: text('session_token').notNull().unique(),
  ipAddress: text('ip_address'),
  userAgent: text('user_agent'),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const workspaces = pgTable('workspaces', {
  id: uuid('id').defaultRandom().primaryKey(),
  name: text('name').notNull(),
  slug: text('slug').notNull().unique(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
});

export const workspaceMembers = pgTable('workspace_members', {
  id: uuid('id').defaultRandom().primaryKey(),
  workspaceId: uuid('workspace_id').references(() => workspaces.id, { onDelete: 'cascade' }).notNull(),
  userId: uuid('user_id').references(() => users.id, { onDelete: 'cascade' }).notNull(),
  role: text('role', { enum: ['owner', 'admin', 'editor', 'viewer'] }).default('editor').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

// -----------------------------------------------------------------------------
// 2. Bases y Tablas
// -----------------------------------------------------------------------------
export const bases = pgTable('bases', {
  id: uuid('id').defaultRandom().primaryKey(),
  workspaceId: uuid('workspace_id').references(() => workspaces.id, { onDelete: 'cascade' }).notNull(),
  name: text('name').notNull(),
  icon: text('icon').default('table').notNull(),
  color: text('color').default('blue').notNull(),
  order: integer('order').default(0).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
});

export const tables = pgTable('tables', {
  id: uuid('id').defaultRandom().primaryKey(),
  baseId: uuid('base_id').references(() => bases.id, { onDelete: 'cascade' }).notNull(),
  name: text('name').notNull(),
  primaryFieldId: uuid('primary_field_id'), // Referencia al campo que identifica la fila
  order: integer('order').default(0).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
});

// -----------------------------------------------------------------------------
// 3. Campos y Metadatos de Formato (Fields)
// -----------------------------------------------------------------------------
export const fields = pgTable('fields', {
  id: uuid('id').defaultRandom().primaryKey(),
  tableId: uuid('table_id').references(() => tables.id, { onDelete: 'cascade' }).notNull(),
  name: text('name').notNull(),
  type: text('type', { 
    enum: [
      'text',        // Texto simple de una línea o multilínea
      'number',      // Entero o flotante con precisión configurable
      'currency',    // Moneda con símbolo, separadores y formato local
      'date',        // Fecha con o sin hora, formato configurable
      'boolean',     // Casilla de verificación (checkbox / switch)
      'select',      // Selección única con paleta de colores
      'multiselect', // Selección múltiple de tags con color
      'formula',     // Expresión calculada de solo lectura
      'relation',    // Vínculo bidireccional a otra tabla
      'attachment'   // Archivos, imágenes y documentos
    ] 
  }).notNull(),
  options: jsonb('options').$type<FieldOptions>().default({}).notNull(),
  order: integer('order').default(0).notNull(),
  width: integer('width').default(200).notNull(), // Ancho visual en píxeles en Grid
  isPrimary: boolean('is_primary').default(false).notNull(),
  required: boolean('required').default(false).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
}, (t) => [
  index('fields_table_id_idx').on(t.tableId),
]);

// -----------------------------------------------------------------------------
// 4. Registros (Records)
// -----------------------------------------------------------------------------
export const records = pgTable('records', {
  id: uuid('id').defaultRandom().primaryKey(),
  tableId: uuid('table_id').references(() => tables.id, { onDelete: 'cascade' }).notNull(),
  order: integer('order').default(0).notNull(),
  version: integer('version').default(1).notNull(), // Concurrencia optimista
  data: jsonb('data').$type<Record<string, any>>().default({}).notNull(),
  content: text('content'), // Notas Markdown completas dentro del registro (estilo Notion)
  createdBy: text('created_by'),
  updatedBy: text('updated_by'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
}, (t) => [
  index('records_table_id_idx').on(t.tableId),
  index('records_table_order_idx').on(t.tableId, t.order),
  index('records_deleted_at_idx').on(t.deletedAt),
]);

// -----------------------------------------------------------------------------
// 5. Relaciones M:N entre Registros
// -----------------------------------------------------------------------------
export const recordRelations = pgTable('record_relations', {
  id: uuid('id').defaultRandom().primaryKey(),
  fieldId: uuid('field_id').references(() => fields.id, { onDelete: 'cascade' }).notNull(),
  sourceRecordId: uuid('source_record_id').references(() => records.id, { onDelete: 'cascade' }).notNull(),
  targetRecordId: uuid('target_record_id').references(() => records.id, { onDelete: 'cascade' }).notNull(),
  order: integer('order').default(0).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
}, (t) => [
  uniqueIndex('source_target_field_idx').on(t.fieldId, t.sourceRecordId, t.targetRecordId),
  index('source_record_idx').on(t.sourceRecordId),
  index('target_record_idx').on(t.targetRecordId),
]);

// -----------------------------------------------------------------------------
// 6. Archivos Adjuntos (Attachments)
// -----------------------------------------------------------------------------
export const recordAttachments = pgTable('record_attachments', {
  id: uuid('id').defaultRandom().primaryKey(),
  recordId: uuid('record_id').references(() => records.id, { onDelete: 'cascade' }).notNull(),
  fieldId: uuid('field_id').references(() => fields.id, { onDelete: 'cascade' }).notNull(),
  filename: text('filename').notNull(),
  safeFilename: text('safe_filename').notNull(),
  mimeType: text('mime_type').notNull(),
  fileSize: integer('file_size').notNull(),
  storagePath: text('storage_path').notNull(),
  isImage: boolean('is_image').default(false).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

// -----------------------------------------------------------------------------
// 7. Vistas Guardadas y Enlaces Públicos
// Consultar las definiciones views y publicLinks en db/schema.ts.
// Migraciones: 0007_shared_views y 0008_public_links.
// -----------------------------------------------------------------------------
// 8. Registro de Auditoría (Audit Log)
// -----------------------------------------------------------------------------
export const auditLogs = pgTable('audit_logs', {
  id: uuid('id').defaultRandom().primaryKey(),
  workspaceId: uuid('workspace_id').notNull(),
  tableId: uuid('table_id').notNull(),
  recordId: uuid('record_id').notNull(),
  action: text('action', { enum: ['create', 'update', 'delete', 'restore'] }).notNull(),
  changedBy: text('changed_by').notNull(),
  oldData: jsonb('old_data'),
  newData: jsonb('new_data'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
}, (t) => [
  index('audit_record_idx').on(t.recordId),
  index('audit_table_created_idx').on(t.tableId, t.createdAt),
]);

// -----------------------------------------------------------------------------
// 9. Tokens de API REST
// -----------------------------------------------------------------------------
export const apiTokens = pgTable('api_tokens', {
  id: uuid('id').defaultRandom().primaryKey(),
  workspaceId: uuid('workspace_id').references(() => workspaces.id, { onDelete: 'cascade' }).notNull(),
  name: text('name').notNull(),
  tokenHash: text('token_hash').notNull().unique(),
  prefix: text('prefix').notNull(), // primeros 8 caracteres (ej. "br_live_")
  permissions: jsonb('permissions').$type<ApiTokenPermissions>().notNull(),
  lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
  expiresAt: timestamp('expires_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});
```

---

## 4. Tipado de estructuras JSONB y configuración de vistas

### `FieldOptions`
```typescript
export interface FieldOptions {
  // Para 'select' y 'multiselect'
  options?: Array<{
    id: string;
    value: string;
    color: string; // ID de PALETA_BASEROW
  }>;

  // Para 'currency'
  currencySymbol?: string;      // ej: "$"
  symbolPosition?: 'prefix' | 'suffix';
  precision?: number;           // ej: 0 para CLP, 2 para USD
  thousandsSeparator?: '.' | ',' | ' ';
  decimalSeparator?: ',' | '.' | '';
  colorNegative?: boolean;      // texto rojo para valores negativos

  // Para 'number'
  format?: 'percent';           // 45 = 45 %, escala 0–100

  // Para 'date'
  dateFormat?: 'DD/MM/YYYY' | 'YYYY-MM-DD' | 'MM/DD/YYYY';
  includeTime?: boolean;
  timeFormat?: '24h' | '12h';

  // Para 'formula'
  formulaExpression?: string;   // ej: "IF({fld_precio} > 1000, {fld_precio} * 0.9, {fld_precio})"
  formulaResultType?: 'number' | 'text' | 'boolean' | 'date';

  // Para 'relation'
  targetTableId?: string;
  inverseFieldId?: string;
  relationType?: 'one-to-many' | 'many-to-many';
}
```

### Configuración de vistas y enlaces públicos

- `views` identifica cada vista por UUID y tabla. `config` contiene la configuración JSONB versionada. `scope` distingue `shared` (por defecto) y `personal`. Una vista personal tiene `owner_id`. Solo una vista compartida por tabla puede ser predeterminada. `is_locked`, `created_by`, `updated_by` y `updated_at` registran bloqueo y cambios.
- `public_links` almacena la clase y el recurso, `token_hash` (huella SHA-256 de 32 bytes y única), opciones JSONB, autor, fechas, revocación y contadores de uso y límites. La migración 0008 elimina `views.is_public` y `views.public_token`.
- Las definiciones vigentes están en [db/schema.ts](../db/schema.ts), [0007_shared_views.sql](../db/migrations/0007_shared_views.sql) y [0008_public_links.sql](../db/migrations/0008_public_links.sql). El esquema de configuración de vistas está en [lib/grid-view-config.ts](../lib/grid-view-config.ts).
- Para la compatibilidad v0/v1 y concurrencia, consulta [Rutas y vistas guardadas](fase_2_3_rutas_y_vistas.md#contrato-de-persistencia-y-api). Para la proyección de datos y el ciclo de vida del enlace, consulta [Enlaces públicos](enlaces_publicos.md).

---

## 5. Módulo de Webhooks, Snapshots y Comentarios Polimórficos

```typescript
// -----------------------------------------------------------------------------
// Webhooks Salientes y Snapshots Atómicos (Issues #28, #30)
// -----------------------------------------------------------------------------
export const webhooks = pgTable('webhooks', {
  id: uuid('id').defaultRandom().primaryKey(),
  tableId: uuid('table_id').references(() => tables.id, { onDelete: 'cascade' }).notNull(),
  name: text('name').notNull(),
  url: text('url').notNull(),
  events: text('events').array().notNull(), // ['rows.created', 'rows.updated', 'rows.deleted']
  secret: text('secret'),
  isActive: boolean('is_active').default(true).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const snapshots = pgTable('snapshots', {
  id: uuid('id').defaultRandom().primaryKey(),
  tableId: uuid('table_id').references(() => tables.id, { onDelete: 'cascade' }).notNull(),
  name: text('name').notNull(),
  description: text('description'),
  schemaSnapshot: jsonb('schema_snapshot').notNull(), // Columnas y metadatos
  recordsSnapshot: jsonb('records_snapshot').notNull(), // Registros completos
  rowCount: integer('row_count').notNull(),
  createdBy: text('created_by').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const comments = pgTable('comments', {
  id: uuid('id').defaultRandom().primaryKey(),
  targetType: text('target_type', { enum: ['row', 'table', 'dashboard', 'card'] }).notNull(),
  targetId: text('target_id').notNull(),
  authorName: text('author_name').notNull(),
  authorEmail: text('author_email').notNull(),
  content: text('content').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});
```

---

## 6. Módulo BI & Business Analytics (Reemplazo de Metabase)

```typescript
// -----------------------------------------------------------------------------
// Carpetas Recursivas N-Niveles, Dashboards y Tarjetas M:N (Issues #32-#36)
// -----------------------------------------------------------------------------

// Carpetas con anidamiento jerárquico infinito (parentId) y personalización visual
export const biFolders = pgTable('bi_folders', {
  id: uuid('id').defaultRandom().primaryKey(),
  workspaceId: uuid('workspace_id').references(() => workspaces.id, { onDelete: 'cascade' }).notNull(),
  baseId: uuid('base_id').references(() => bases.id, { onDelete: 'cascade' }),
  parentId: uuid('parent_id'), // Auto-referencia para N-niveles de subcarpetas
  name: text('name').notNull(),
  code: text('code'), // Ej: '01', '03.2'
  icon: text('icon'), // Soporte de emojis o nombres de icono
  color: text('color'), // Token de color Yarken (blue, purple, emerald, etc.)
  description: text('description'),
  order: integer('order').default(0).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

// Dashboards analíticos consolidadores
export const biDashboards = pgTable('bi_dashboards', {
  id: text('id').primaryKey(), // Ej: 'D001', 'D003'
  workspaceId: uuid('workspace_id').references(() => workspaces.id, { onDelete: 'cascade' }).notNull(),
  folderId: uuid('folder_id').references(() => biFolders.id, { onDelete: 'set null' }),
  name: text('name').notNull(),
  description: text('description'),
  tags: text('tags').array(),
  isStarred: boolean('is_starred').default(false).notNull(),
  order: integer('order').default(0).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

// Tarjetas Analíticas Autónomas (KPIs K001-K999, Gráficos G001-G999, Tablas T001-T999)
export const biCards = pgTable('bi_cards', {
  id: text('id').primaryKey(), // Ej: 'K007', 'G001'
  dashboardId: text('dashboard_id').references(() => biDashboards.id, { onDelete: 'set null' }),
  folderId: uuid('folder_id').references(() => biFolders.id, { onDelete: 'set null' }),
  name: text('name').notNull(),
  description: text('description'),
  type: text('type', { enum: ['metric', 'chart', 'table', 'markdown'] }).notNull(),
  chartType: text('chart_type', { enum: ['line', 'bar', 'pie', 'funnel', 'gauge', 'heatmap'] }),
  queryConfig: jsonb('query_config').notNull(), // { dataset, sql, metrics, dimensions, filters }
  timeRange: text('time_range').default('30d').notNull(),
  comparePeriod: text('compare_period').default('mom').notNull(),
  visualizationSettings: jsonb('visualization_settings').default({}).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

// Relación M:N entre Dashboards y Tarjetas Analíticas
export const biDashboardCards = pgTable('bi_dashboard_cards', {
  id: uuid('id').defaultRandom().primaryKey(),
  dashboardId: text('dashboard_id').references(() => biDashboards.id, { onDelete: 'cascade' }).notNull(),
  cardId: text('card_id').references(() => biCards.id, { onDelete: 'cascade' }).notNull(),
  gridPosJson: jsonb('grid_pos_json').notNull().default({ x: 0, y: 0, w: 6, h: 4 }),
  parameterMappings: jsonb('parameter_mappings').default({}).notNull(),
  order: integer('order').default(0).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

// Umbrales y Alertas Operativas
export const biThresholds = pgTable('bi_thresholds', {
  id: uuid('id').defaultRandom().primaryKey(),
  cardId: text('card_id').references(() => biCards.id, { onDelete: 'cascade' }).notNull(),
  name: text('name').notNull(),
  optimalCondition: text('optimal_condition'),
  warningCondition: text('warning_condition'),
  criticalCondition: text('critical_condition'),
  status: text('status', { enum: ['optimal', 'warning', 'critical'] }).default('optimal').notNull(),
  notificationChannels: text('notification_channels').array().default(['telegram']),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});
```

