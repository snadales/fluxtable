import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { WIDTHS } from './mock-app';
import { openTable } from './mock-table';

test.use({ timezoneId: 'America/Santiago' });

test('envía solo lo escrito, convertido por tipo, y ofrece ver el registro', async ({ page, baseURL }) => {
  const sent: unknown[] = [];
  await openTable(page, baseURL!, sent, '/t/865/v/form');
  await page.getByLabel('Código', { exact: true }).fill('PRUEBA-1');
  await page.getByLabel('Cantidad', { exact: true }).fill('1.234,5');
  await page.getByLabel('Monto', { exact: true }).fill('1.500.000');
  await page.getByLabel('Estado', { exact: true }).selectOption('op-1');
  await page.getByLabel('Entrega', { exact: true }).fill('2026-09-06');
  await page.getByLabel('Listo', { exact: true }).check();
  await page.getByLabel('Avance', { exact: true }).fill('45');
  await page.getByRole('button', { name: 'Guardar y Crear Registro' }).dblclick();

  await expect(page.getByRole('button', { name: 'Ver registro' })).toBeVisible();
  await expect(page.getByLabel('Código', { exact: true })).toHaveValue('');
  expect(sent).toEqual([{
    'Código': 'PRUEBA-1', Cantidad: 1234.5, Monto: 1500000, Estado: 'op-1',
    Entrega: '2026-09-06', Listo: true, Avance: 45,
  }]);
});

test('si la API rechaza o no hay red, conserva lo escrito y marca el campo', async ({ page, baseURL }) => {
  const sent: unknown[] = [];
  let offline = false;
  await openTable(page, baseURL!, sent, '/t/865/v/form', (route) => offline
    ? route.abort()
    : route.fulfill({ status: 409, json: { error: 'UNIQUE_FIELD_CONFLICT', fieldId: 'f-code' } }));
  const code = page.getByLabel('Código', { exact: true });
  const save = page.getByRole('button', { name: 'Guardar y Crear Registro' });
  await code.fill('REPETIDO');
  await save.click();
  await expect(code).toHaveAttribute('aria-invalid', 'true');
  await expect(code).toHaveValue('REPETIDO');

  offline = true;
  await save.click();
  await expect(page.getByText('Revisa la conexión')).toBeVisible();
  await expect(code).toHaveValue('REPETIDO');
});

const columns = [
  { id: 'f-code', name: 'Código', type: 'text', isPrimary: true, required: true },
  { id: 'f-qty', name: 'Cantidad', type: 'number' },
  { id: 'f-mail', name: 'Correo', type: 'text', options: { format: 'email' } },
  { id: 'f-web', name: 'Sitio', type: 'text', options: { format: 'url' } },
  { id: 'f-state', name: 'Estado', type: 'select', options: { options: [{ id: 'op-1', value: 'Pendiente' }] } },
  { id: 'f-tags', name: 'Canales', type: 'multiselect', options: { options: [{ id: 'c-1', value: 'Web' }, { id: 'c-2', value: 'Tienda' }] } },
  { id: 'f-date', name: 'Entrega', type: 'date' },
  { id: 'f-done', name: 'Listo', type: 'boolean' },
  { id: 'f-rating', name: 'Nota', type: 'rating' },
];

for (const width of WIDTHS) {
  test(`cada control tiene etiqueta, error enlazado y foco a ${width} px`, async ({ page, baseURL }) => {
    await page.setViewportSize({ width, height: 844 });
    const sent: unknown[] = [];
    await openTable(page, baseURL!, sent, '/t/865/v/form', undefined, columns);
    const code = page.getByLabel('Código', { exact: true });
    for (const name of ['Cantidad', 'Correo', 'Sitio', 'Estado', 'Entrega', 'Listo']) {
      await expect(page.getByLabel(name, { exact: true })).toBeVisible();
    }
    await expect(page.getByLabel('Correo')).toHaveAttribute('inputmode', 'email');
    await expect(page.getByLabel('Sitio')).toHaveAttribute('inputmode', 'url');
    await expect(page.getByLabel('Cantidad')).toHaveAttribute('inputmode', 'decimal');
    await expect(code).toHaveAttribute('aria-required', 'true');
    await expect(code).toHaveAccessibleDescription('Obligatorio');
    await expect(page.getByRole('group', { name: 'Canales' }).getByRole('checkbox')).toHaveCount(2);
    await expect(page.getByRole('group', { name: 'Nota' }).getByRole('radio')).toHaveCount(6);

    const quantity = page.getByLabel('Cantidad');
    await quantity.fill('abc');
    await page.getByRole('button', { name: 'Guardar y Crear Registro' }).click();
    await expect(code).toBeFocused();
    await expect(code).toHaveAccessibleDescription('Este campo es obligatorio. Obligatorio');
    await expect(quantity).toHaveAttribute('aria-invalid', 'true');
    await expect(quantity).toHaveAccessibleDescription(/número válido/);
    const { violations } = await new AxeBuilder({ page })
      .withRules(['label', 'select-name', 'color-contrast', 'aria-valid-attr-value', 'aria-allowed-attr'])
      .include('form').analyze();
    expect(violations.flatMap((v) => v.nodes.map((n) => `${v.id}: ${n.html.slice(0, 160)}`))).toEqual([]);

    await code.fill('PRUEBA-2');
    await quantity.fill('2');
    await page.getByRole('checkbox', { name: 'Tienda' }).check();
    await page.getByRole('radio', { name: '4' }).check();
    await page.getByRole('button', { name: 'Guardar y Crear Registro' }).click();
    await expect(page.getByRole('button', { name: 'Ver registro' })).toBeVisible();
    expect(sent).toEqual([{ 'Código': 'PRUEBA-2', Cantidad: 2, Canales: ['c-2'], Nota: 4 }]);
    await expect(page.getByRole('radio', { name: 'Sin calificar' })).toBeChecked();
  });
}
