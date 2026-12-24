import { expect, test, type Page } from '@playwright/test';
import { openTable } from './mock-table';

const long = 'texto muy largo '.repeat(1250);
const columns = [
  { id: 'f-code', name: 'Código', type: 'text', isPrimary: true, width: 1000 },
  { id: 'f-note', name: 'Nota', type: 'text' },
  { id: 'f-short', name: 'Corta', type: 'text', width: 40 },
  { id: 'f-a', name: 'Extra A', type: 'text', width: 400 },
  { id: 'f-b', name: 'Extra B', type: 'text', width: 400 },
];
const rows = [{ id: 'a', order: '0', 'Código': long, Nota: long, Corta: 'x', 'Extra A': 'a', 'Extra B': 'b' }];

const widthOf = async (page: Page, name: string) =>
  (await page.getByRole('columnheader', { name: new RegExp(name) }).boundingBox())!.width;

for (const width of [1440, 1180, 820]) {
  test(`texto de 20.000 caracteres: anchos acotados y foco visible a ${width} px`, async ({ page, baseURL }) => {
    await page.setViewportSize({ width, height: 900 });
    await openTable(page, baseURL!, [], '/t/865', undefined, columns, rows);
    const grid = page.getByRole('grid');
    await expect(grid).toBeVisible();
    const scroller = page.locator('.grid-scroll');
    const visible = await scroller.evaluate((el) => el.clientWidth);
    for (const header of await grid.getByRole('columnheader').all()) {
      expect((await header.boundingBox())!.width).toBeLessThanOrEqual(601);
    }
    expect(await widthOf(page, 'Código')).toBeLessThanOrEqual(visible * 0.4 + 1);
    expect(await widthOf(page, 'Corta')).toBeGreaterThanOrEqual(79);
    expect((await grid.getByRole('row').nth(1).boundingBox())!.height).toBeLessThan(80);

    // Recorre las celdas con el teclado, ida y vuelta: la enfocada nunca queda tapada ni fuera.
    await page.locator('[data-cell="0:0"]').focus();
    const check = async (col: number) => {
      const cell = page.locator(`[data-cell="0:${col}"]`);
      await expect(cell).toBeFocused();
      await expect.poll(() => cell.evaluate((el) => {
        const area = el.closest('.grid-scroll')!.getBoundingClientRect();
        const box = el.getBoundingClientRect();
        const fixed = el.parentElement!.children[1].getBoundingClientRect().right;
        return box.left >= fixed - 1 && (box.right <= area.right + 1 || box.left <= fixed + 1);
      })).toBe(true);
    };
    for (let col = 1; col < columns.length; col++) {
      await page.keyboard.press('ArrowRight');
      await check(col);
    }
    for (let col = columns.length - 2; col > 0; col--) {
      await page.keyboard.press('ArrowLeft');
      await check(col);
    }
  });
}

test('respeta el ancho guardado en la vista tras recargar', async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const view = { id: 'ventas', name: 'Ventas', isDefault: true, scope: 'shared', updatedAt: '2026-11-20T10:00:00.000Z',
    config: { v: 1, filters: { op: 'and', conditions: [] }, sorts: [], hiddenFieldIds: [], fieldWidths: { Nota: 320 } } };
  await openTable(page, baseURL!, [], '/t/865', undefined, columns, rows, [view]);
  await expect.poll(() => widthOf(page, 'Nota')).toBeCloseTo(320, 0);
  await page.reload();
  await expect.poll(() => widthOf(page, 'Nota')).toBeCloseTo(320, 0);
});
