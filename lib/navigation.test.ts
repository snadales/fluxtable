import { expect, it } from 'vitest';
import { dashboardPath, dashboardTab, safeNext } from './navigation';
import { gridPath, readFilters } from './grid-navigation';

it.each(['//evil.com', 'https://evil.com', '/\\evil.com', '/%2fevil', '/d/../login', '/api/auth/google'])('descarta %s', path => {
  expect(safeNext(path)).toBe('/');
});
it('conserva búsqueda, registro y filtros locales, incluso al vaciar una vista', () => {
  const filters = { op: 'or' as const, conditions: [{ id: '1', fieldId: 'Nombre', operator: 'contains' as const, value: 'A&B' }] };
  expect(safeNext('/t/865')).toBe('/t/865');
  expect(readFilters(JSON.stringify(filters.conditions))).toEqual({ ...filters, op: 'and' });
  const path = gridPath('865', 'v1', 'r1', 'uno + dos', filters);
  expect(safeNext(path)).toBe(path);
  const url = new URL(path, 'https://example.test');
  expect(url.pathname).toBe('/t/865/v/v1');
  expect(url.searchParams.get('r')).toBe('r1');
  expect(url.searchParams.get('q')).toBe('uno + dos');
  expect(readFilters(url.searchParams.get('f'))).toEqual(filters);
  expect(gridPath('865', 'v1', undefined, '', filters, filters)).not.toContain('?');
  expect(gridPath('865', 'v1', undefined, '', { op: 'and', conditions: [] }, filters)).toContain('f=');
});
it.each(['{', '[{}]', ' '.repeat(2047) + '[]'])('rechaza filtros inválidos o excesivos', raw => {
  expect(readFilters(raw)).toBeNull();
});
it('resuelve pestañas desde uno, por nombre o por defecto', () => {
  const tabs = [{ id: 'a', name: 'Inicio' }, { id: 'b', name: 'Ventas' }];
  expect(safeNext(dashboardPath('d1', 2))).toBe('/d/d1?tab=2');
  expect(dashboardTab(tabs, '2')).toBe(tabs[1]);
  expect(dashboardTab(tabs, 'vent')).toBe(tabs[1]);
  expect(dashboardTab(tabs, '9')).toBe(tabs[0]);
});
