import { expect, test, type Page } from '@playwright/test';
import { mockApp } from './mock-app';

const rows = Array.from({ length: 25 }, (_, i) => ({ id: `fila-${i}`, order: String(i), 'Código': `PED-${i + 1}` }));

async function open(page: Page, baseURL: string) {
  await mockApp(page, baseURL, {
    '/api/database/rows/table/865': { results: rows },
  });
  await page.goto('/t/865');
  await expect(page.getByRole('main').getByText('PED-1', { exact: true })).toBeVisible();
}

/** Alto del contenedor de filas y filas de datos completas que se ven en él, bajo la cabecera. */
const measure = (page: Page) => page.getByRole('main').evaluate((main) => {
  const box = main.getBoundingClientRect();
  const scroller = main.querySelector('.grid-scroll')!.getBoundingClientRect();
  const header = main.querySelector('thead')!.getBoundingClientRect();
  const visible = [...main.querySelectorAll('tbody tr')].filter((row) => {
    const r = row.getBoundingClientRect();
    return /PED-/.test(row.textContent ?? '') && r.top >= header.bottom - 1 &&
      r.bottom <= Math.min(box.bottom, scroller.bottom);
  });
  return { height: main.clientHeight, visible: visible.length };
});

for (const size of [{ width: 844, height: 390 }, { width: 932, height: 430 }]) {
  test.describe(`teléfono horizontal ${size.width}×${size.height}`, () => {
    test.use({ viewport: size, hasTouch: true });

    test('las filas ocupan al menos el 60 % y se llega a la última', async ({ page, baseURL }) => {
      await open(page, baseURL!);
      const { height, visible } = await measure(page);
      expect(height).toBeGreaterThanOrEqual(size.height * 0.6);
      expect(visible).toBeGreaterThanOrEqual(3);

      const last = page.getByRole('main').getByText('PED-25', { exact: true });
      await last.scrollIntoViewIfNeeded();
      await expect(last).toBeInViewport();
      await expect(page.getByRole('columnheader', { name: /Código/ })).toBeInViewport();
      await expect(page.getByRole('navigation', { name: 'Navegación móvil' })).toBeInViewport();
    });
  });
}

// Con las barras de Safari a la vista, un iPhone horizontal deja unos 280 px de alto (snadales/fluxtable#97).
test.describe('teléfono horizontal con la barra de Safari', () => {
  test.use({ viewport: { width: 844, height: 280 }, hasTouch: true });

  test('se ven al menos tres filas, también con filtros y borrador', async ({ page, baseURL }) => {
    await open(page, baseURL!);
    expect((await measure(page)).visible).toBeGreaterThanOrEqual(3);

    await page.getByRole('button', { name: 'Filtro', exact: true }).click();
    await page.getByRole('button', { name: 'Añadir condición' }).click();
    await page.getByPlaceholder(/valor/i).fill('PED');
    await page.getByRole('button', { name: 'Aplicar', exact: true }).click();
    await expect(page.getByText('Vista modificada')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Limpiar' })).toBeVisible();
    expect((await measure(page)).visible).toBeGreaterThanOrEqual(3);

    // Las cabeceras son opacas (las filas no se transparentan) y la navegación no resta alto.
    const colors = await page.locator('.grid-scroll thead th').evaluateAll(
      (cells) => cells.map((c) => getComputedStyle(c).backgroundColor));
    for (const color of colors) expect(color).toMatch(/^rgb\(/);
    const nav = (await page.getByRole('navigation', { name: 'Navegación móvil' }).boundingBox())!;
    expect(nav.x).toBe(0);
    expect(nav.height).toBe(280);
  });
});
