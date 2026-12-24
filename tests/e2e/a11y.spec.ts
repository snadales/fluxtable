import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { mockApp, WIDTHS } from './mock-app';

const fields = [
  { id: 'f-name', name: 'Nombre', type: 'text', isPrimary: true },
  { id: 'f-qty', name: 'Cantidad', type: 'number' },
  { id: 'f-state', name: 'Etapa', type: 'select', options: { options: [{ id: 'a', value: 'Pendiente' }] } },
  { id: 'f-date', name: 'Entrega', type: 'date' },
  { id: 'f-done', name: 'Listo', type: 'boolean' },
  { id: 'f-progress', name: 'Avance', type: 'progress' },
  { id: 'f-note', name: 'Nota', type: 'rating' },
];
const card = { id: 'k', code: 'K001', name: 'Ventas del mes', chartType: 'kpi', visualConfigJson: {},
  queryConfigJson: { tableOrView: 'pedidos', metrics: [{ alias: 'total' }] } };
const dashboard = { id: 'informe', name: 'Ventas', code: 'D1', access: { canEdit: true }, cards: [card], tabs: [] };

// Un día del mes anterior que la grilla mensual igual muestra, para medir sus registros.
const otherMonth = () => {
  const d = new Date();
  d.setDate(0);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

async function open(page: Page, baseURL: string, path: string, replies: Parameters<typeof mockApp>[2] = {}) {
  const record = { id: 'r1', order: '1', _version: 1, Nombre: 'Proveedor A', Cantidad: 2, Etapa: 'a',
    Entrega: new Date().toISOString().slice(0, 10), Listo: true, Avance: 40, Nota: 3 };
  const previous = { ...record, id: 'r2', order: '2', Nombre: 'Proveedor B', Entrega: otherMonth() };
  const saved: Record<string, unknown>[] = [];
  await mockApp(page, baseURL, {
    '/api/database/fields/table/865': fields,
    '/api/database/rows/table/865': (route: any) => route.fulfill({ json: { results: [record, previous] } }),
    '/api/database/rows/table/865/r1': (route: any) => {
      const { version: _version, textos_vistos: _seen, ...changes } = route.request().postDataJSON();
      saved.push(changes);
      Object.assign(record, changes, { _version: record._version + 1 });
      return route.fulfill({ json: record });
    },
    '/api/bi/dashboards': { dashboards: [dashboard] },
    '/api/bi/dashboards/informe': { dashboard },
    '/api/bi/query': { data: [{ total: 10 }], columns: ['total'], meta: { cached: true } },
    ...replies,
  });
  await page.goto(path);
  await expect(page.locator('.app-shell')).toBeVisible();
  return saved;
}

const screens = [
  ['inicio', '/', 'text=Prueba'],
  ['tabla', '/t/865', 'text=Proveedor A'],
  ['Kanban', '/t/865/v/kanban', 'text=Proveedor A'],
  ['calendario', '/t/865/v/calendar', 'text=Proveedor A'],
  ['formulario', '/t/865/v/form', 'form'],
  ['dashboard', '/d/informe', 'text=Ventas del mes'],
] as const;

async function expectContrast(page: Page, ready: string) {
  await expect(page.locator(ready).locator('visible=true').first()).toBeVisible();
  await page.waitForLoadState('networkidle');
  const { violations } = await new AxeBuilder({ page }).withRules(['color-contrast']).analyze();
  expect(violations.flatMap((v) => v.nodes.map((n) => `${n.any[0]?.message} ${n.html.slice(0, 200)}`))).toEqual([]);
}

for (const width of WIDTHS) {
  for (const [name, path, ready] of screens) {
    test(`${name} a ${width} px: todos los botones y selectores tienen nombre`, async ({ page, baseURL }) => {
      await page.setViewportSize({ width, height: 844 });
      await open(page, baseURL!, path);
      await expect(page.locator(ready).locator('visible=true').first()).toBeVisible();
      const { violations } = await new AxeBuilder({ page })
        .withRules(['button-name', 'select-name', 'label', 'aria-command-name', 'aria-input-field-name'])
        .analyze();
      expect(violations.flatMap((v) => v.nodes.map((n) => `${v.id}: ${n.html.slice(0, 160)}`))).toEqual([]);
    });
  }

  for (const [name, path, ready] of screens) {
    test(`${name} a ${width} px: contraste AA`, async ({ page, baseURL }) => {
      await page.setViewportSize({ width, height: 844 });
      await open(page, baseURL!, path);
      await expectContrast(page, ready);
    });
  }

  test(`tarjeta de dashboard con error a ${width} px: contraste AA`, async ({ page, baseURL }) => {
    await page.setViewportSize({ width, height: 844 });
    await open(page, baseURL!, '/d/informe', {
      '/api/bi/query': (route: any) => route.fulfill({ status: 500, json: { message: 'Fuente no disponible' } }),
    });
    await expectContrast(page, 'text=No se pudo cargar');
  });

  test(`la calificación se cambia solo con teclado a ${width} px`, async ({ page, baseURL }) => {
    await page.setViewportSize({ width, height: 844 });
    test.skip(width < 768, 'En teléfono se edita como número en la tarjeta.');
    const saved = await open(page, baseURL!, '/t/865');
    const rating = page.getByRole('slider', { name: 'Calificación de Proveedor A' });
    await expect(rating).toHaveAttribute('aria-valuetext', '3 de 5');
    await rating.focus();
    await page.keyboard.press('ArrowRight');
    await expect(rating).toHaveAttribute('aria-valuetext', '4 de 5');
    await expect(rating).toBeFocused();
    await expect.poll(() => saved.at(-1)?.Nota).toBe(4);
  });
}
