import { describe, expect, it } from 'vitest';
import { cardFields, kanbanLanes } from '@/lib/kanban';

const options = [{ id: 'a', value: 'Pendiente' }, { id: 'b', value: 'Listo' }];
const row = (data: Record<string, unknown>) => ({ data });

describe('tablero Kanban', () => {
  it('agrupa por opción y deja el resto en «Sin asignar»', () => {
    const rows = [row({ e: 'a' }), row({ e: 'Listo' }), row({ e: '' }), row({ e: 'borrada' })];
    expect(kanbanLanes('e', options, rows).map((l) => [l.name, l.rows.length]))
      .toEqual([['Sin asignar', 2], ['Pendiente', 1], ['Listo', 1]]);
    expect(kanbanLanes('e', options, [row({ e: 'a' })]).map((l) => l.name)).toEqual(['Pendiente', 'Listo']);
  });

  it('muestra hasta cuatro campos con valor, sin el título ni el campo del tablero', () => {
    const columns = ['t', 'e', 'v', 'c', 'd', 'f', 'g'].map((id) => ({ id }));
    const data = row({ t: 'Título', e: 'a', v: '', c: 0, d: false, f: 'x', g: 'y' });
    expect(cardFields(columns, data, 't', 'e').map((c) => c.id)).toEqual(['c', 'd', 'f', 'g']);
    expect(cardFields([...columns, { id: 'h' }], row({ ...data.data, h: 'z' }), 't', 'e')).toHaveLength(4);
  });
});
