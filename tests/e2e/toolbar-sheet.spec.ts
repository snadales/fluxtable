import { expect, test, type Page } from '@playwright/test';
import { openTable } from './mock-table';

/** El punto central del elemento le pertenece: nada (p. ej. la navegación) lo tapa. */
const onTop = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).evaluate((el) => {
  const box = el.getBoundingClientRect();
  return el.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
});

async function fillsScreen(page: Page, name: string) {
  const box = (await page.getByRole('dialog', { name }).boundingBox())!;
  expect(box).toMatchObject(page.viewportSize()!);
  expect(box.y).toBe(0);
}

test('filtros a 390 px: hoja completa, tres condiciones y Aplicar sobre la navegación', async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openTable(page, baseURL!, [], '/t/865');
  await page.getByRole('button', { name: 'Filtro', exact: true }).click();
  await fillsScreen(page, 'Filtros de vista');
  const sheet = page.getByRole('dialog', { name: 'Filtros de vista' });
  for (let i = 0; i < 3; i++) await sheet.getByRole('button', { name: 'Añadir condición' }).click();
  await expect(sheet.getByLabel('Campo del filtro')).toHaveCount(3);
  expect(await onTop(page, 'Aplicar')).toBe(true);
  expect(await onTop(page, 'Cerrar filtros')).toBe(true);
  await page.getByRole('button', { name: 'Aplicar', exact: true }).click();
  await expect(sheet).toHaveCount(0);
});

test('en teléfono horizontal, orden, grupo y campos usan la misma hoja', async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 844, height: 390 });
  await openTable(page, baseURL!, [], '/t/865');
  for (const [button, sheet] of [['Ordenar', 'Ordenar registros'], ['Agrupar', 'Agrupar registros'], ['Campos', 'Campos visibles']]) {
    await page.getByRole('button', { name: button, exact: true }).click();
    await fillsScreen(page, sheet);
    expect(await onTop(page, 'Aplicar')).toBe(true);
    await page.getByRole('button', { name: 'Aplicar', exact: true }).click();
    await expect(page.getByRole('dialog', { name: sheet })).toHaveCount(0);
  }
});

for (const width of [820, 1280]) {
  test(`a ${width} px el panel sigue flotante`, async ({ page, baseURL }) => {
    await page.setViewportSize({ width, height: 1000 });
    await openTable(page, baseURL!, [], '/t/865');
    await page.getByRole('button', { name: 'Filtro', exact: true }).click();
    const box = (await page.getByRole('dialog', { name: 'Filtros de vista' }).boundingBox())!;
    expect(box.width).toBeLessThan(width);
    await expect(page.getByRole('button', { name: 'Aplicar', exact: true })).toHaveCount(0);
  });
}

// Safari de iOS recorta una hoja fija dentro de contenedores con overflow y amplía la página si el campo
// tiene menos de 16 px; Playwright no reproduce ninguno de los dos, así que se comprueban sus causas (#99).
test('en iPhone horizontal ningún contenedor recorta los filtros ni el campo provoca zoom', async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 844, height: 280 });
  await openTable(page, baseURL!, [], '/t/865');
  const open = page.getByRole('button', { name: /^Filtro( \(\d+\))?$/ });
  await open.click();
  const sheet = page.getByRole('dialog', { name: 'Filtros de vista' });
  for (let i = 0; i < 3; i++) await sheet.getByRole('button', { name: 'Añadir condición' }).click();
  await fillsScreen(page, 'Filtros de vista');
  const clipping = () => open.evaluate((el) => {
    let count = 0;
    for (let node = el.parentElement; node && !node.matches('body'); node = node.parentElement) {
      if (getComputedStyle(node).overflow !== 'visible') count++;
    }
    return count;
  });
  expect(await clipping()).toBe(0);
  for (const field of await sheet.locator('input, select').all()) {
    expect(await field.evaluate((el) => parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(16);
  }
  expect(await onTop(page, 'Aplicar')).toBe(true);
  expect(await onTop(page, 'Cerrar filtros')).toBe(true);
  await page.getByRole('button', { name: 'Aplicar', exact: true }).click();
  await expect(sheet).toHaveCount(0);
  expect(await clipping()).toBeGreaterThan(0);
});
