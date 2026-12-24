import { expect, test } from '@playwright/test';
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
