import { expect, test, type Page } from '@playwright/test';
import { openTable } from './mock-table';

const rows = [1, 2].map((n) => ({ id: `r${n}`, order: String(n), Código: `P-${n}`, Nota: 3, Listo: true, Avance: 50 }));

/**
 * Controles visibles bajo 24×24 sin la excepción de espaciado de WCAG 2.5.8 (un círculo de
 * 24 px centrado en el control no toca otro control). Deshacer y Rehacer esperan la decisión de #86.
 */
const tooSmall = (page: Page) => page.evaluate(() => {
  const all = Array.from(document.querySelectorAll<HTMLElement>('button, a[href], input, select, [role="slider"]'))
    .filter((el) => el.checkVisibility({ opacityProperty: false, visibilityProperty: true }))
    .filter((el) => !/^(Deshacer|Rehacer)/.test(el.getAttribute('aria-label') ?? el.title))
    .map((el) => ({ el, box: el.getBoundingClientRect() }))
    .filter(({ box }) => box.width > 1 && box.height > 1);
  return all.filter(({ el, box }) => {
    if (box.width >= 24 && box.height >= 24) return false;
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    return all.some((other) => other.el !== el && !el.contains(other.el) && !other.el.contains(el) &&
      Math.hypot(x - Math.max(other.box.left, Math.min(x, other.box.right)), y - Math.max(other.box.top, Math.min(y, other.box.bottom))) < 12);
  }).map(({ el, box }) => `${el.getAttribute('aria-label') ?? el.textContent?.trim()} ${Math.round(box.width)}x${Math.round(box.height)}`);
});

for (const viewport of [{ width: 1180, height: 820 }, { width: 820, height: 1180 }]) {
  test.describe(`iPad ${viewport.width}×${viewport.height}`, () => {
    test.use({ viewport, hasTouch: true });

    test('ningún control bajo 24×24 y la calificación abre un control grande', async ({ page, baseURL }) => {
      const sent: unknown[] = [];
      await openTable(page, baseURL!, sent, '/t/865', undefined, undefined, rows);
      await expect(page.getByRole('slider', { name: 'Calificación de P-1' })).toBeVisible();
      expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches)).toBe(true);
      expect(await tooSmall(page)).toEqual([]);
      const toolbar = (await page.getByRole('button', { name: 'Filtro', exact: true }).boundingBox())!;
      expect(toolbar.height).toBeGreaterThanOrEqual(44);

      await page.getByRole('slider', { name: 'Calificación de P-1' }).locator('span').nth(1).tap();
      const picker = page.getByRole('dialog', { name: 'Calificación de P-1' });
      await expect(picker).toBeVisible();
      expect(sent).toHaveLength(0);
      const four = picker.getByRole('button', { name: '4 de 5' });
      expect((await four.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      await four.tap();
      await expect(picker).toHaveCount(0);
      expect(JSON.stringify(sent)).toContain('4');
    });
  });
}

test('con ratón, un clic en la estrella cambia la calificación sin diálogo', async ({ page, baseURL }) => {
  const sent: unknown[] = [];
  await openTable(page, baseURL!, sent, '/t/865', undefined, undefined, rows);
  await page.getByRole('slider', { name: 'Calificación de P-1' }).locator('span').nth(3).click();
  await expect.poll(() => sent.length).toBe(1);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(await tooSmall(page)).toEqual([]);
});
