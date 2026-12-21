import { expect, it } from 'vitest';
import { gridViewConfig, normalizeConfig } from '@/lib/grid-view-config';
import { mapViewFields, queryGrid } from '@/lib/grid-query';

const columns = [
  { id: 'Estado', fieldId: 'e', type: 'select', options: { options: [{ id: '1', value: 'En curso' }] } },
  { id: 'Total', fieldId: 't', type: 'number' },
];
const rows = [
  { data: { Estado: '1', Total: 2 } }, { data: { Estado: '2', Total: 12 } }, { data: { Estado: '1', Total: 11 } },
];
const legacy = {
  filters: [
    { id: 'a', fieldId: 'Estado', operator: 'equal', value: 'EN CURSO' },
    { id: 'b', fieldId: 'Total', operator: 'greater', value: '10' },
  ],
  sorts: [{ id: 'c', fieldId: 'Total', direction: 'desc' }], hiddenFieldIds: ['Total'],
};

it('aplica los mismos filtros y orden con nombres v0 y con identificadores v1', () => {
  const config = normalizeConfig(gridViewConfig.parse(legacy));
  const stored = mapViewFields(config, columns, true);
  expect(stored.hiddenFieldIds).toEqual(['t']);
  expect(stored.filters.conditions[0].fieldId).toBe('e');
  expect(mapViewFields(stored, [{ ...columns[1], id: 'Importe' }]).sorts[0].fieldId).toBe('Importe');
  const restored = mapViewFields(normalizeConfig(gridViewConfig.parse(stored)), columns);
  for (const { filters, sorts } of [config, restored]) {
    expect(queryGrid(rows, columns, filters, sorts, '')).toEqual([rows[2]]);
    expect(queryGrid(rows, columns, { ...filters, op: 'or' }, sorts, '')).toEqual([rows[1], rows[2], rows[0]]);
    expect(queryGrid(rows, columns.slice(0, 1), filters, sorts, '2')).toEqual([rows[0]]);
  }
});

it('rechaza versiones, operadores y anchos inválidos', () => {
  const config = normalizeConfig(gridViewConfig.parse(legacy));
  for (const changes of [{ v: 2 }, { filters: { op: 'xor', conditions: [] } }, { fieldWidths: { t: -1 } }]) {
    expect(gridViewConfig.safeParse({ ...config, ...changes }).success).toBe(false);
  }
});
