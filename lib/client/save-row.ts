/** Envía en serie las escrituras de un mismo registro: una sola en curso por fila. */
export function createRowQueue() {
  const tails = new Map<string, Promise<unknown>>();
  return <T>(rowId: string, task: () => Promise<T>): Promise<T> => {
    const run = (tails.get(rowId) ?? Promise.resolve()).then(task, task);
    tails.set(rowId, run.catch(() => undefined));
    return run;
  };
}

export type Cells = Record<string, unknown>;
export type ServerRow = Record<string, any>;
export type Conflict = { rowId: string; changes: Cells; current: ServerRow };
export type SaveResult =
  | { status: 'saved' | 'discarded'; row: ServerRow; pending: Set<string> }
  | { status: 'error'; code?: string; message?: string; pending: Set<string> };

const VERSION_CONFLICTS = ['CONFLICT_OPTIMISTIC_LOCK', 'CONFLICT_CONCURRENT_UPDATE'];
const normal = (value: unknown) => JSON.stringify(value === '' || value === undefined ? null : value);

/**
 * Guardado de celdas con control de versión. Un envío por fila a la vez; ante un 409
 * relee la fila: si las celdas editadas no cambiaron reintenta una vez, y si cambiaron
 * pregunta si conservar el valor propio («mine») o usar el actual («theirs»).
 */
export function createRowSaver(request: typeof fetch = (input, init) => fetch(input, init)) {
  const queue = createRowQueue();
  const versions = new Map<string, number>();
  const stale = new Map<string, number>(); // conflictos vistos por fila
  const waiting = new Map<string, string[]>(); // celdas con envío pendiente
  const markStale = (rowId: string) => stale.set(rowId, (stale.get(rowId) ?? 0) + 1);

  function saveRow(rowId: string, options: {
    url: string;
    changes: Cells;
    base: Cells; // valores que la persona veía antes de editar
    extra?: Record<string, unknown>;
    ask: (conflict: Conflict) => Promise<'mine' | 'theirs'>;
  }): Promise<SaveResult> {
    const { url, changes, extra, ask } = options;
    const columns = Object.keys(changes);
    const seen = stale.get(rowId) ?? 0;
    waiting.set(rowId, [...(waiting.get(rowId) ?? []), ...columns]);
    const done = () => {
      const rest = [...(waiting.get(rowId) ?? [])];
      columns.forEach((column) => rest.splice(rest.indexOf(column), 1));
      waiting.set(rowId, rest);
      return new Set(rest);
    };

    return queue(rowId, async (): Promise<SaveResult> => {
      let base = options.base;
      // Si hubo un conflicto mientras esperaba turno, se compara antes de enviar.
      let check = (stale.get(rowId) ?? 0) > seen;
      let retried = false;
      try {
        for (;;) {
          let failure: { error?: string; message?: string } = {};
          if (!check) {
            const response = await request(url, {
              method: 'PATCH',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ ...changes, ...extra, version: versions.get(rowId) }),
            });
            if (response.ok) {
              const row = await response.json();
              if (row._version) versions.set(rowId, row._version);
              return { status: 'saved', row, pending: done() };
            }
            failure = await response.json().catch(() => ({}));
            if (response.status !== 409 || !VERSION_CONFLICTS.includes(failure.error ?? '')) {
              return { status: 'error', code: failure.error, message: failure.message, pending: done() };
            }
            markStale(rowId);
          }

          const read = await request(url);
          if (!read.ok) return { status: 'error', pending: done() };
          const current: ServerRow = await read.json();
          if (current._version) versions.set(rowId, current._version);
          const untouched = columns.every((column) =>
            normal(current[column]) === normal(base[column]) || normal(current[column]) === normal(changes[column]));
          if (untouched) {
            if (!check) {
              if (retried) return { status: 'error', code: failure.error, pending: done() };
              retried = true;
            }
            check = false;
            continue;
          }
          if (await ask({ rowId, changes, current }) === 'theirs') {
            return { status: 'discarded', row: current, pending: done() };
          }
          base = Object.fromEntries(columns.map((column) => [column, current[column]]));
          check = false;
          retried = false;
        }
      } catch {
        return { status: 'error', pending: done() };
      }
    });
  }

  return { queue, versions, markStale, saveRow };
}
