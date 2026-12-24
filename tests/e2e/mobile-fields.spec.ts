import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { openTable } from './mock-table';

const uuid = '3f2b6c1e-8a4d-4e2b-9c1a-7d5e2f9a0b11';
const channels = [{ id: 'op1', value: 'Web', color: 'blue' }, { id: 'op3', value: 'Tienda', color: 'emerald' }];
const columns = [
  { id: 'f-code', name: 'Código', type: 'text', isPrimary: true },
  { id: 'f-tags', name: 'Canales', type: 'multiselect', options: { options: channels } },
  { id: 'f-state', name: 'Estado', type: 'select', options: { options: [{ id: 'op-9', value: 'Pendiente' }] } },
  { id: 'f-date', name: 'Entrega', type: 'date' },
  { id: 'f-qty', name: 'Cantidad', type: 'number' },
  { id: 'f-pct', name: 'Margen', type: 'number', options: { format: 'percent' } },
  { id: 'f-amount', name: 'Monto', type: 'currency' },
  { id: 'f-done', name: 'Listo', type: 'boolean' },
  { id: 'f-file', name: 'Guía', type: 'attachment' },
  { id: 'f-rel', name: 'Proveedor', type: 'relation' },
  { id: 'f-formula', name: 'Total', type: 'formula' },
  { id: 'f-lookup', name: 'Ciudad', type: 'lookup' },
  { id: 'f-rollup', name: 'Suma', type: 'rollup' },
];
const row = {
  id: uuid, order: '0',
  'Código': 'PRUEBA-1', Canales: ['op3', 'op1'], Estado: 'op-9', Entrega: '2026-12-24', Cantidad: 1234.5,
  Margen: 45, Monto: 9900, Listo: true, 'Guía': [{ name: 'guia.pdf' }], Proveedor: [uuid],
  Total: 10, Ciudad: ['Santiago'], Suma: 7,
};

async function openRecord(page: Page, baseURL: string, width: number, sent: unknown[]) {
  await page.setViewportSize({ width, height: 844 });
  await openTable(page, baseURL, sent, `/t/865?r=${uuid}`, undefined, columns, [row]);
  const panel = page.getByLabel('Detalle del registro');
  await expect(panel).toBeVisible();
  return panel;
}

test('teléfono: cada tipo con su control y nada calculado editable', async ({ page, baseURL }) => {
  const sent: unknown[] = [];
  const panel = await openRecord(page, baseURL!, 390, sent);
  await expect(panel.getByRole('group', { name: 'Canales' }).getByRole('checkbox', { name: 'Web' })).toBeChecked();
  await expect(panel.getByLabel('Estado', { exact: true })).toHaveValue('op-9');
  await expect(panel.getByLabel('Entrega', { exact: true })).toHaveAttribute('type', 'date');
  for (const name of ['Cantidad', 'Margen', 'Monto']) {
    await expect(panel.getByLabel(name, { exact: true })).toHaveAttribute('inputmode', 'decimal');
  }
  await expect(panel.getByLabel('Cantidad', { exact: true })).toHaveValue('1234,5');
  await expect(panel.getByRole('checkbox', { name: 'Listo' })).toBeChecked();
  for (const name of ['Guía', 'Proveedor', 'Total', 'Ciudad', 'Suma']) {
    const group = panel.getByRole('group', { name, exact: true });
    await expect(group).toContainText('Solo lectura');
    await expect(group.locator('input, select, textarea')).toHaveCount(0);
  }
  await expect(panel).not.toContainText(uuid);
  await expect(panel).not.toContainText(/op-?\d/);

  // Abrir y salir de cada control sin cambios no guarda nada.
  for (const name of ['Código', 'Estado', 'Entrega', 'Cantidad', 'Margen', 'Monto']) {
    await panel.getByLabel(name, { exact: true }).focus();
    await panel.getByLabel(name, { exact: true }).blur();
  }
  expect(sent).toEqual([]);

  const quantity = panel.getByLabel('Cantidad', { exact: true });
  await quantity.fill('abc');
  await quantity.blur();
  await expect(quantity).toHaveValue('abc');
  await expect(quantity).toHaveAttribute('aria-invalid', 'true');
  await expect(quantity).toHaveAccessibleDescription('Escribe un número válido');
  expect(sent).toEqual([]);

  const { violations } = await new AxeBuilder({ page })
    .withRules(['label', 'select-name', 'color-contrast'])
    .include('.record-drawer').analyze();
  expect(violations.flatMap((v) => v.nodes.map((n) => `${v.id}: ${n.html.slice(0, 160)}`))).toEqual([]);

  await quantity.fill('2,5');
  await quantity.blur();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]).toMatchObject({ Cantidad: 2.5 });
});

for (const width of [820, 1280]) {
  test(`registro completo sin identificadores a ${width} px`, async ({ page, baseURL }) => {
    const panel = await openRecord(page, baseURL!, width, []);
    for (const text of ['Tienda', 'Web', '24/12/2026', '1.234,5', 'guia.pdf', 'Registro relacionado', 'Santiago']) {
      await expect(panel).toContainText(text);
    }
    await expect(panel).not.toContainText(uuid);
    await expect(panel).not.toContainText(/op-?\d/);
  });
}
