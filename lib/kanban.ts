/** Reparto de registros y contenido de las tarjetas del tablero (snadales/fluxtable#98). */

interface Column { id: string; isPrimary?: boolean }
interface Row { data: Record<string, unknown> }
interface Option { id: string; value: string; color?: string }

const empty = (value: unknown) => value === null || value === undefined || value === '';

/** Una columna por opción y, si hay registros sin una opción válida, «Sin asignar» al inicio. */
export function kanbanLanes<R extends Row>(fieldId: string, options: Option[], rows: R[]) {
  const lanes = options.map((option) => ({
    id: option.id as string | null,
    name: option.value,
    color: option.color,
    rows: rows.filter((row) => row.data[fieldId] === option.id || row.data[fieldId] === option.value),
  }));
  const assigned = new Set(lanes.flatMap((lane) => lane.rows));
  const rest = rows.filter((row) => !assigned.has(row));
  return rest.length ? [{ id: null, name: 'Sin asignar', color: undefined, rows: rest }, ...lanes] : lanes;
}

/** Hasta cuatro campos visibles con valor, en el orden de la vista, sin el título ni el campo del tablero. */
export function cardFields<C extends Column>(columns: C[], row: Row, titleId: string | undefined, stackId: string): C[] {
  return columns
    .filter((column) => column.id !== titleId && column.id !== stackId && !empty(row.data[column.id]))
    .slice(0, 4);
}
