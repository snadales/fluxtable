import { afterEach, describe, expect, it, vi } from 'vitest';
import { createNoteSaver, patchNotes, type NoteResult } from '../client/notes';

afterEach(() => { vi.useRealTimers(); });

describe('guardado de notas', () => {
  it('envía 1,5 s después de dejar de escribir, de a un envío', async () => {
    vi.useFakeTimers();
    const sent: string[] = [];
    const saver = createNoteSaver(async (_row, _table, content) => { sent.push(content); return { ok: true }; }, () => {});
    saver.edit('r', 't', 'ho', '');
    await vi.advanceTimersByTimeAsync(1000);
    saver.edit('r', 't', 'hola', '');
    await vi.advanceTimersByTimeAsync(1499);
    expect(sent).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(sent).toEqual(['hola']);
    expect(saver.dirty('r')).toBe(false);
  });

  it('conserva el borrador si falla y permite reintentar', async () => {
    let result: NoteResult = { ok: false, message: 'No se guardó' };
    const saver = createNoteSaver(async () => result, () => {});
    saver.edit('r', 't', 'texto', '');
    expect(await saver.flush('r')).toBe(false);
    expect(saver.get('r')).toMatchObject({ draft: 'texto', status: 'error' });
    expect(saver.hasPending()).toBe(true);
    result = { ok: true };
    expect(await saver.flush('r')).toBe(true);
    expect(saver.hasPending()).toBe(false);
  });

  const server = (note: string) => vi.fn(async (_url: unknown, init?: RequestInit) => {
    if (!init) return Response.json({ _content: note, _version: 5 });
    return JSON.parse(String(init.body)).version === 5
      ? Response.json({ _version: 6 })
      : Response.json({ error: 'CONFLICT_OPTIMISTIC_LOCK' }, { status: 409 });
  });

  it('reintenta solo si la nota no cambió en el servidor', async () => {
    const request = server('antes');
    expect(await patchNotes({ url: '/r', content: 'mía', base: 'antes', version: 4, request }))
      .toMatchObject({ ok: true, version: 6, conflicted: true });
  });

  it('no pisa en silencio la nota de otra persona', async () => {
    const request = server('de otra persona');
    expect(await patchNotes({ url: '/r', content: 'mía', base: 'antes', version: 4, request }))
      .toMatchObject({ ok: false, base: 'de otra persona', version: 5 });
    expect(request).toHaveBeenCalledTimes(2);
  });
});
