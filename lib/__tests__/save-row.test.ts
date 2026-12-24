import { describe, expect, it, vi } from 'vitest';
import { createRowSaver, type Conflict } from '../client/save-row';

/** Servidor mínimo con el mismo contrato de versión que PATCH de fila. */
function server(row: Record<string, any> = { _version: 1, a: 'uno', b: 'dos' }) {
  const sent: any[] = [];
  const request = vi.fn(async (_url: unknown, init?: RequestInit) => {
    if (!init) return Response.json(row);
    const { version, textos_vistos, ...changes } = JSON.parse(String(init.body));
    sent.push({ version, ...changes });
    if (version && version !== row._version) {
      return Response.json({ error: 'CONFLICT_OPTIMISTIC_LOCK' }, { status: 409 });
    }
    Object.assign(row, changes, { _version: row._version + 1 });
    return Response.json(row);
  });
  return { row, sent, request };
}
const other = (row: Record<string, any>, changes: object) => Object.assign(row, changes, { _version: row._version + 1 });
const edit = (column: string, from: unknown, to: unknown, ask: (c: Conflict) => Promise<'mine' | 'theirs'> = async () => 'theirs') =>
  ({ url: '/r', changes: { [column]: to }, base: { [column]: from }, ask });

describe('guardado de celdas con versión', () => {
  it('diez ediciones seguidas de la misma fila no generan conflicto', async () => {
    const api = server();
    const saver = createRowSaver(api.request);
    saver.versions.set('f', 1);
    const ask = vi.fn(async () => 'theirs' as const);
    const results = await Promise.all(Array.from({ length: 10 }, (_, i) =>
      saver.saveRow('f', edit('a', i ? `v${i - 1}` : 'uno', `v${i}`, ask))));
    expect(results.every((r) => r.status === 'saved')).toBe(true);
    expect(api.sent.map((s) => s.version)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(ask).not.toHaveBeenCalled();
  });

  it('sin versión conocida no la inventa', async () => {
    const api = server();
    await createRowSaver(api.request).saveRow('f', edit('a', 'uno', 'x'));
    expect(api.sent[0]).toEqual({ a: 'x' });
  });

  it('celdas distintas: reintenta sola y conserva ambos valores', async () => {
    const api = server();
    const saver = createRowSaver(api.request);
    saver.versions.set('f', 1);
    other(api.row, { b: 'ajeno' });
    const ask = vi.fn(async () => 'theirs' as const);
    const result = await saver.saveRow('f', edit('a', 'uno', 'mío', ask));
    expect(result).toMatchObject({ status: 'saved', row: { a: 'mío', b: 'ajeno' } });
    expect(ask).not.toHaveBeenCalled();
    expect(api.sent).toHaveLength(2);
  });

  it.each([['mine', 'saved', 'mío'], ['theirs', 'discarded', 'ajeno']] as const)(
    'misma celda, respuesta %s', async (answer, status, final) => {
      const api = server();
      const saver = createRowSaver(api.request);
      saver.versions.set('f', 1);
      other(api.row, { a: 'ajeno' });
      const ask = vi.fn(async () => answer);
      const result = await saver.saveRow('f', edit('a', 'uno', 'mío', ask));
      expect(result.status).toBe(status);
      expect(api.row.a).toBe(final);
      expect(ask).toHaveBeenCalledOnce();
    });

  it('una edición en cola no pisa en silencio lo que otra persona cambió', async () => {
    const api = server();
    const saver = createRowSaver(api.request);
    saver.versions.set('f', 1);
    other(api.row, { b: 'ajeno' });
    const ask = vi.fn(async () => 'theirs' as const);
    const [first, second] = await Promise.all([
      saver.saveRow('f', edit('a', 'uno', 'mío', ask)),
      saver.saveRow('f', edit('b', 'dos', 'también mío', ask)),
    ]);
    expect(first).toMatchObject({ status: 'saved', pending: new Set(['b']) });
    expect(second.status).toBe('discarded');
    expect(api.row.b).toBe('ajeno');
  });

  it('el texto que cambió bajo una decisión no se reintenta', async () => {
    const request = vi.fn(async () => Response.json({ error: 'SEEN_TEXT_MISMATCH', message: 'Cambió' }, { status: 409 }));
    const result = await createRowSaver(request).saveRow('f', edit('a', 'uno', 'x'));
    expect(result).toMatchObject({ status: 'error', code: 'SEEN_TEXT_MISMATCH' });
    expect(request).toHaveBeenCalledOnce();
  });
});
