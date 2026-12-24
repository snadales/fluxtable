import { expect, test } from '@playwright/test';
import { openTable } from './mock-table';

test('la fila nueva va vacía y recibe el foco', async ({ page, baseURL }) => {
  const sent: unknown[] = [];
  await openTable(page, baseURL!, sent);
  await page.getByRole('button', { name: 'Nueva fila' }).last().click();
  await expect(page.locator('[data-cell="0:0"]')).toBeFocused();
  expect(sent).toEqual([{}]);
});

for (const delay of [0, 800]) {
  test(`un doble clic crea una sola fila (respuesta en ${delay} ms)`, async ({ page, baseURL }) => {
    const sent: unknown[] = [];
    await openTable(page, baseURL!, sent, '/t/865', async route => {
      await new Promise(done => setTimeout(done, delay));
      await route.fulfill({ status: 201, json: { id: `nueva-${sent.length}`, order: '0' } });
    });
    // Dos pulsaciones separadas, como un doble toque: sin contador de clics del navegador.
    const button = page.getByRole('button', { name: 'Nueva fila' }).last();
    await button.click();
    await page.waitForTimeout(120);
    await button.click();
    await expect(page.locator('[data-cell="0:0"]')).toBeVisible();
    await page.waitForTimeout(300);
    expect(sent).toHaveLength(1);
  });
}

test('dos clics separados crean dos filas', async ({ page, baseURL }) => {
  const sent: unknown[] = [];
  await openTable(page, baseURL!, sent);
  const button = page.getByRole('button', { name: 'Nueva fila' }).last();
  await button.click();
  await expect(page.locator('[data-cell="0:0"]')).toBeFocused();
  await page.waitForTimeout(700);
  await button.click();
  await expect.poll(() => sent.length).toBe(2);
});

test.describe('teléfono', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });
  test('un doble toque crea una sola ficha', async ({ page, baseURL }) => {
    const sent: unknown[] = [];
    await openTable(page, baseURL!, sent);
    const button = page.locator('[data-new-record]');
    await button.dblclick();
    await page.waitForTimeout(500);
    expect(sent).toHaveLength(1);
  });
});
