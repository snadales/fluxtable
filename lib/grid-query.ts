import type { GridViewConfig } from './grid-view-config';

type Column = { id: string; fieldId?: string; type: string; options?: { options?: { id: string; value: string }[] } };

// La API de filas de la grilla usa nombres. Persistir UUID para sobrevivir a cambios de nombre.
export function mapViewFields(config: GridViewConfig, columns: Column[], toIds = false) {
  const keys = new Map(columns.map(c => toIds ? [c.id, c.fieldId ?? c.id] : [c.fieldId ?? c.id, c.id]));
  const key = (id: string) => keys.get(id) ?? id;
  const optional = (id: string | null) => id && key(id);
  return {
    ...config,
    filters: { op: config.filters.op, conditions: config.filters.conditions.map(f => ({ ...f, fieldId: key(f.fieldId) })) },
    sorts: config.sorts.map(s => ({ ...s, fieldId: key(s.fieldId) })),
    hiddenFieldIds: config.hiddenFieldIds.map(key),
    fieldOrder: config.fieldOrder.map(key),
    fieldWidths: Object.fromEntries(Object.entries(config.fieldWidths).map(([id, width]) => [key(id), width])),
    groupByFieldId: optional(config.groupByFieldId),
    kanban: { stackFieldId: optional(config.kanban.stackFieldId) },
    calendar: { dateFieldId: optional(config.calendar.dateFieldId) },
  };
}

export function queryGrid<T extends { data: Record<string, unknown> }>(
  rows: T[], columns: Column[], group: GridViewConfig['filters'], sorts: GridViewConfig['sorts'], searchQuery: string,
) {
  const known = new Set(columns.map(c => c.id));
  const filters = group.conditions.filter(f => known.has(f.fieldId));
  sorts = sorts.filter(s => known.has(s.fieldId));
  let result = [...rows];

  // 1. Búsqueda por texto libre
  if (searchQuery.trim()) {
    const q = searchQuery.toLowerCase();
    result = result.filter((r) =>
      Object.values(r.data).some((val) =>
        String(val ?? '').toLowerCase().includes(q)
      )
    );
  }

  // 2. Filtros avanzados
  if (filters.length > 0) {
    const choicesByField = new Map(columns.filter((column) => column.type === 'select').map((column) => [
      column.id, (column.options?.options ?? []) as Array<{ id: string; value: string }>,
    ]));
    result = result.filter((row) => {
      const matches = (flt: typeof filters[number]) => {
        const val = row.data[flt.fieldId];
        const strVal = String(val ?? '').toLowerCase();
        const targetVal = flt.value.toLowerCase();
        const optionLabel = choicesByField.get(flt.fieldId)
          ?.find((choice) => choice.id === val)?.value.toLowerCase();
        const labels = optionLabel === undefined ? [strVal] : [strVal, optionLabel];

        switch (flt.operator) {
          case 'equal':
            return labels.includes(targetVal);
          case 'not_equal':
            return !labels.includes(targetVal);
          case 'contains':
            return labels.some((label) => label.includes(targetVal));
          case 'not_contains':
            return labels.every((label) => !label.includes(targetVal));
          case 'greater':
            return Number(val) > Number(flt.value);
          case 'less':
            return Number(val) < Number(flt.value);
          case 'empty':
            return val === null || val === undefined || val === '';
          case 'not_empty':
            return val !== null && val !== undefined && val !== '';
          default:
            return true;
        }
      };
      return group.op === 'or' ? filters.some(matches) : filters.every(matches);
    });
  }

  // 3. Ordenamientos multinivel
  if (sorts.length > 0) {
    result.sort((a, b) => {
      for (const st of sorts) {
        const valA = a.data[st.fieldId];
        const valB = b.data[st.fieldId];
        if (valA === valB) continue;
        if (valA === null || valA === undefined) return 1;
        if (valB === null || valB === undefined) return -1;

        const numA = Number(valA);
        const numB = Number(valB);
        const isNum = !isNaN(numA) && !isNaN(numB) && typeof valA !== 'boolean';

        const diff = isNum ? numA - numB : String(valA).localeCompare(String(valB));
        if (diff !== 0) {
          return st.direction === 'asc' ? diff : -diff;
        }
      }
      return 0;
    });
  }

  return result;
}
