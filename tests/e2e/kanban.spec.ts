import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { mockApp, WIDTHS } from './mock-app';

const fields = [
  { id: 'f-name', name: 'Nombre', type: 'text', isPrimary: true },
  { id: 'f-state', name: 'Etapa', type: 'select', options: { options: [{ id: 'a', value: 'Pendiente' }, { id: 'b', value: 'Hecho' }] } },
  { id: 'f-amount', name: 'Monto', type: 'currency' },
  { id: 'f-note', name: 'Nota', type: 'rating' },
];

async function openBoard(page: Page, baseURL: string, columns = fields) {
  // El registro vive en la prueba: al recargar se entrega lo guardado.
  const records: Record<string, unknown>[] = [
    { id: 'r1', order: '1', _version: 1, Nombre: 'Proveedor A', Etapa: 'a', Monto: 1500, Nota: 3 },
    { id: 'r2', order: '2', _version: 1, Nombre: '', Etapa: '', Monto: null, Nota: null },
  ];
  await mockApp(page, baseURL, {
    '/api/database/fields/table/865': columns,
    '/api/database/rows/table/865': (route: any) => route.fulfill({ json: { results: records } }),
    '/api/database/rows/table/865/r1': (route: any) => {
      const { version: _version, textos_vistos: _seen, ...changes } = route.request().postDataJSON();
      Object.assign(records[0], changes, { _version: 2 });
      return route.fulfill({ json: records[0] });
    },
  });
  await page.goto('/t/865/v/kanban');
}

const lane = (page: Page, name: string) => page.getByRole('region', { name, exact: true });

for (const width of WIDTHS) {
  test(`tablero genérico a ${width} px: título real, mover con teclado y persistencia`, async ({ page, baseURL }) => {
    await page.setViewportSize({ width, height: 844 });
    await openBoard(page, baseURL!);
    await expect(lane(page, 'Pendiente').getByRole('button', { name: 'Proveedor A', exact: true })).toBeVisible();
    await expect(lane(page, 'Pendiente')).toContainText('$ 1.500');
    await expect(lane(page, 'Pendiente')).toContainText('3 de 5');
    await expect(lane(page, 'Sin asignar').getByRole('button', { name: 'Sin nombre', exact: true })).toBeVisible();
    await expect(page.getByText(/FOB|Arribo|Código Contenedor/)).toHaveCount(0);

    const { violations } = await new AxeBuilder({ page }).include('section[aria-label]').analyze();
    expect(violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id)).toEqual([]);

    const move = page.getByRole('button', { name: 'Mover a… «Proveedor A»' });
    await move.focus();
    await page.keyboard.press('Enter');
    await lane(page, 'Pendiente').getByRole('button', { name: 'Hecho' }).focus();
    await page.keyboard.press('Enter');
    await expect(lane(page, 'Hecho')).toContainText('Proveedor A');
    await expect(move).toBeFocused();
    await page.reload();
    await expect(lane(page, 'Hecho')).toContainText('Proveedor A');
  });
}

test.describe('con pantalla táctil', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });
  test('mover una tarjeta tocando', async ({ page, baseURL }) => {
    await openBoard(page, baseURL!);
    await page.getByRole('button', { name: 'Mover a… «Proveedor A»' }).tap();
    await lane(page, 'Pendiente').getByRole('button', { name: 'Hecho' }).tap();
    await expect(lane(page, 'Hecho')).toContainText('Proveedor A');
  });
});

test('sin campo de selección se explica qué falta', async ({ page, baseURL }) => {
  await openBoard(page, baseURL!, [fields[0], fields[2]]);
  await expect(page.getByText(/necesita un campo de selección/)).toBeVisible();
  await expect(page.getByRole('region', { name: 'Pendiente' })).toHaveCount(0);
});
