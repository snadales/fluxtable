import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseLocaleNumber, readFormValues, type FormColumn } from '../form-values';

const columns: FormColumn[] = [
  { id: 'Nombre', fieldId: 'f-text', type: 'text' },
  { id: 'Cantidad', fieldId: 'f-number', type: 'number' },
  { id: 'Monto', fieldId: 'f-currency', type: 'currency' },
  { id: 'Margen', fieldId: 'f-percent', type: 'number', options: { format: 'percent' } },
  { id: 'Entrega', fieldId: 'f-date', type: 'date' },
  { id: 'Estado', fieldId: 'f-select', type: 'select' },
  { id: 'Etiquetas', fieldId: 'f-multi', type: 'multiselect' },
  { id: 'Listo', fieldId: 'f-bool', type: 'boolean' },
  { id: 'Nota', fieldId: 'f-rating', type: 'rating' },
  { id: 'Avance', fieldId: 'f-progress', type: 'progress' },
  { id: 'Total', fieldId: 'f-formula', type: 'formula' },
  { id: 'Archivo', fieldId: 'f-file', type: 'attachment' },
];

const form = (entries: [string, string][]) => {
  const data = new FormData();
  entries.forEach(([name, value]) => data.append(name, value));
  return data;
};

describe('formulario: valores escritos', () => {
  const previousTz = process.env.TZ;
  beforeAll(() => { process.env.TZ = 'America/Santiago'; });
  afterAll(() => { process.env.TZ = previousTz; });

  it('convierte cada tipo capturable y conserva la fecha', () => {
    expect(readFormValues(columns, form([
      ['f-text', ' Pedido uno '], ['f-number', '1.234,5'], ['f-currency', '$ 1.500.000'],
      ['f-percent', '45'], ['f-date', '2026-09-06'], ['f-select', 'op-1'],
      ['f-multi', 'a'], ['f-multi', 'b'], ['f-bool', 'on'], ['f-rating', '4'], ['f-progress', '0'],
      ['f-formula', '9'], ['f-file', 'x'],
    ]))).toEqual({
      errors: {},
      values: {
        Nombre: ' Pedido uno ', Cantidad: 1234.5, Monto: 1500000, Margen: 45, Entrega: '2026-09-06',
        Estado: 'op-1', Etiquetas: ['a', 'b'], Listo: true, Nota: 4, Avance: 0,
      },
    });
  });

  it('no envía nada cuando no se escribió nada', () => {
    expect(readFormValues(columns, form([['f-text', ''], ['f-number', '  '], ['f-select', '']])))
      .toEqual({ values: {}, errors: {} });
  });

  it('marca el campo con error en vez de descartarlo o inventar un valor', () => {
    const { values, errors } = readFormValues(columns, form([
      ['f-number', '12a'], ['f-percent', '101'], ['f-rating', '6'],
    ]));
    expect(values).toEqual({});
    expect(Object.keys(errors)).toEqual(['Cantidad', 'Margen', 'Nota']);
  });

  it('interpreta separadores', () => {
    expect(['1.234,5', '1234.5', '1.000', '0.500', '-3,2', '1,234.5', ''].map(parseLocaleNumber))
      .toEqual([1234.5, 1234.5, 1000, 0.5, -3.2, null, null]);
  });
});

it('marca los campos obligatorios vacíos, salvo las casillas (#94)', () => {
  const columns = [
    { id: 'Código', type: 'text', required: true },
    { id: 'Canales', type: 'multiselect', required: true },
    { id: 'Listo', type: 'boolean', required: true },
  ];
  expect(Object.keys(readFormValues(columns, new FormData()).errors)).toEqual(['Código', 'Canales']);
});
