/** Las vistas analíticas guardan el identificador de cada opción; en pantalla va su etiqueta (snadales/fluxtable#175). */
export type OptionLabels = Record<string, Record<string, string>>;

type Field = { name: string; type: string; options: unknown };
type Query = {
  dimensions?: { field?: string; alias?: string; dateTrunc?: string }[];
  metrics?: unknown[];
};

const selectTypes = ['select', 'multiselect', 'single_select', 'multiple_select'];

export function optionLabels(fields: Field[], query: Query, columnName: (name: string) => string): OptionLabels {
  const byColumn: OptionLabels = {};
  for (const field of fields) {
    const choices = (field.options as { options?: unknown } | null)?.options;
    if (!selectTypes.includes(field.type) || !Array.isArray(choices)) continue;
    const entries = choices.flatMap(c => typeof c?.id === 'string' && typeof c?.value === 'string' ? [[c.id, c.value]] : []);
    if (entries.length) byColumn[columnName(field.name)] = Object.fromEntries(entries);
  }
  // Sin dimensiones ni métricas la consulta devuelve las columnas tal cual; si no, solo cuentan las dimensiones.
  if (!query.dimensions?.length) return query.metrics?.length ? {} : byColumn;
  const result: OptionLabels = {};
  for (const { field, alias, dateTrunc } of query.dimensions) {
    if (field && !dateTrunc && Object.hasOwn(byColumn, field)) result[alias || field] = byColumn[field];
  }
  return result;
}

/** Traduce un valor (o una lista, también como texto JSON) conservando lo que no sea una opción conocida. */
export function labelValue<T>(labels: Record<string, string> | undefined, value: T): T | string {
  if (!labels) return value;
  const one = (v: unknown) => typeof v === 'string' && Object.hasOwn(labels, v) ? labels[v] : String(v);
  if (Array.isArray(value)) return value.map(one).join(', ');
  if (typeof value !== 'string') return value;
  if (value.startsWith('[')) {
    try {
      const parsed: unknown = JSON.parse(value);
      if (Array.isArray(parsed)) return parsed.map(one).join(', ');
    } catch { /* texto común que empieza con corchete */ }
  }
  return Object.hasOwn(labels, value) ? labels[value] : value;
}
