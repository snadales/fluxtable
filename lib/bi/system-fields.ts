/**
 * Columnas de sistema que exponen las vistas de reportes (#82). Fuente única para el generador de
 * vistas, el estado del dashboard y la consulta. No importa la base: la usa también el navegador.
 */
export const ROW_CREATED_AT = 'row_created_at';
export const ROW_UPDATED_AT = 'row_updated_at';

// Los dashboards guardados usan `created_at`; las tablas propias de `public` no tienen prefijo `row_`.
const PAIRS: Array<[string, string]> = [['created_at', ROW_CREATED_AT], ['updated_at', ROW_UPDATED_AT]];

export function usesSystemFields(config: unknown): boolean {
  return /"(?:row_)?(?:created|updated)_at"/.test(JSON.stringify(config) ?? '');
}

/**
 * Traduce los nombres de sistema que la relación no tiene a su equivalente existente. Una columna
 * propia con ese nombre tiene prioridad. No modifica la configuración recibida ni la guardada.
 */
export function resolveSystemFields<T extends Record<string, any>>(config: T, columns: Set<string>): T {
  const rename = (name: any) => {
    if (typeof name !== 'string' || columns.has(name)) return name;
    const pair = PAIRS.find(p => p.includes(name));
    const other = pair?.find(n => n !== name);
    return other && columns.has(other) ? other : name;
  };
  const withField = (item: any, key: string) => (item && key in item ? { ...item, [key]: rename(item[key]) } : item);
  // El orden puede referirse al alias de una columna del resultado: ese no se traduce.
  const aliases = new Set<string>();

  const next: Record<string, any> = { ...config };
  if (Array.isArray(next.dimensions)) {
    next.dimensions = next.dimensions.map((d: any) => {
      // La columna del resultado conserva el nombre guardado, que usa la tarjeta para dibujar.
      aliases.add(d.alias || d.field);
      return { ...d, field: rename(d.field), alias: d.alias || d.field };
    });
  }
  if (Array.isArray(next.metrics)) {
    next.metrics = next.metrics.map((m: any) => {
      if (m?.alias) aliases.add(m.alias);
      return withField(m, 'field');
    });
  }
  if ('metricColumn' in next) next.metricColumn = rename(next.metricColumn);
  if (Array.isArray(next.filters)) next.filters = next.filters.map((f: any) => withField(withField(f, 'field'), 'column'));
  if (Array.isArray(next.sort)) next.sort = next.sort.map((s: any) => (aliases.has(s.field) ? s : withField(s, 'field')));
  if (next.dateRange) next.dateRange = withField(next.dateRange, 'field');
  return next as T;
}
