/** Guardado de las notas de un registro: borrador en memoria, envío diferido y reintento. */
export type NoteResult =
  | { ok: true }
  | { ok: false; message: string; base?: string };

export type NoteStatus = 'saving' | 'saved' | 'error';

type Entry = {
  tableId: string;
  draft: string;
  base: string; // última nota confirmada por el servidor
  status?: NoteStatus;
  message?: string;
  timer?: ReturnType<typeof setTimeout>;
  running?: Promise<boolean>;
};

export function createNoteSaver(
  send: (rowId: string, tableId: string, content: string, base: string) => Promise<NoteResult>,
  onChange: () => void,
  delay = 1500,
) {
  const entries = new Map<string, Entry>();
  const dirty = (rowId: string) => {
    const entry = entries.get(rowId);
    return !!entry && (entry.draft !== entry.base || !!entry.running);
  };

  const flush = (rowId: string): Promise<boolean> => {
    const entry = entries.get(rowId);
    if (!entry) return Promise.resolve(true);
    clearTimeout(entry.timer);
    if (entry.running) return entry.running;
    if (entry.draft === entry.base) return Promise.resolve(true);

    const run = async () => {
      while (entry.draft !== entry.base) {
        const content = entry.draft;
        entry.status = 'saving';
        onChange();
        const result = await send(rowId, entry.tableId, content, entry.base).catch(
          (): NoteResult => ({ ok: false, message: 'No se guardó' }),
        );
        if (!result.ok) {
          entry.status = 'error';
          entry.message = result.message;
          if (result.base !== undefined) entry.base = result.base;
          return false;
        }
        entry.base = content;
      }
      entry.status = 'saved';
      return true;
    };
    entry.running = run().finally(() => {
      entry.running = undefined;
      onChange();
    });
    return entry.running;
  };

  return {
    dirty,
    flush,
    hasPending: () => [...entries.keys()].some(dirty),
    get: (rowId: string) => entries.get(rowId),
    discard(rowId: string) {
      clearTimeout(entries.get(rowId)?.timer);
      entries.delete(rowId);
    },
    edit(rowId: string, tableId: string, draft: string, saved: string) {
      let entry = entries.get(rowId);
      if (!entry || !dirty(rowId)) {
        clearTimeout(entry?.timer);
        entry = { tableId, draft, base: saved };
        entries.set(rowId, entry);
      }
      entry.draft = draft;
      entry.status = entry.running ? 'saving' : undefined;
      clearTimeout(entry.timer);
      entry.timer = setTimeout(() => void flush(rowId), delay);
      onChange();
    },
  };
}

/**
 * PATCH de las notas con la versión conocida. Ante un 409 relee la fila: si la nota
 * no cambió (otra persona editó otra celda) reintenta una vez; si cambió, avisa.
 */
export async function patchNotes(options: {
  url: string;
  content: string;
  base: string;
  version?: number;
  request?: typeof fetch;
}): Promise<NoteResult & { version?: number; row?: Record<string, any>; conflicted?: boolean }> {
  const { url, content, base, request = fetch } = options;
  const patch = (version?: number) => request(url, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ _content: content, version }),
  });
  let response = await patch(options.version);

  const conflicted = response.status === 409;
  if (conflicted) {
    const read = await request(url);
    if (!read.ok) return { ok: false, message: 'No se guardó' };
    const current = await read.json();
    const remote: string = current._content ?? '';
    if (remote !== base && remote !== content) {
      return {
        ok: false,
        message: 'No se guardó: otra persona cambió esta nota. Reintentar reemplaza su versión',
        base: remote,
        version: current._version,
        row: current,
        conflicted,
      };
    }
    response = await patch(current._version);
  }

  if (!response.ok) return { ok: false, message: 'No se guardó' };
  const saved = await response.json();
  return { ok: true, version: saved._version, row: saved, conflicted };
}
