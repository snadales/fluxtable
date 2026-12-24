/** Envía en serie las escrituras de un mismo registro: una sola en curso por fila. */
export function createRowQueue() {
  const tails = new Map<string, Promise<unknown>>();
  return <T>(rowId: string, task: () => Promise<T>): Promise<T> => {
    const run = (tails.get(rowId) ?? Promise.resolve()).then(task, task);
    tails.set(rowId, run.catch(() => undefined));
    return run;
  };
}
