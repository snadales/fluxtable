import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { mockApp, WIDTHS } from './mock-app';

const dashboard = { id: 'informe', name: 'Ventas', code: 'D1', access: { canEdit: true }, cards: [], tabs: [] };

interface Case {
  title: string;
  path: string;
  /** Devuelve el control que abre el diálogo, ya a la vista. */
  trigger: (page: Page) => Promise<Locator>;
}

const cases: Case[] = [
  {
    title: 'Nueva Tarjeta / Reporte',
    path: '/d/informe',
    trigger: async (page) => page.getByRole('button', { name: 'Añadir Tarjeta' }),
  },
];

const inside = (dialog: Locator) => dialog.evaluate((el) => el.contains(document.activeElement));

for (const width of WIDTHS) {
  for (const item of cases) {
    test(`«${item.title}» a ${width} px: foco atrapado, axe, Escape y retorno`, async ({ page, baseURL }) => {
      await page.setViewportSize({ width, height: 844 });
      await mockApp(page, baseURL!, {
        '/api/bi/dashboards': { dashboards: [dashboard] },
        '/api/bi/dashboards/informe': { dashboard },
      });
      await page.goto(item.path);
      const trigger = await item.trigger(page);
      await trigger.click();
      const dialog = page.getByRole('dialog', { name: item.title });
      await expect(dialog).toBeVisible();
      await expect.poll(() => inside(dialog)).toBe(true);

      for (let i = 0; i < 30; i++) {
        await page.keyboard.press(i % 3 === 2 ? 'Shift+Tab' : 'Tab');
        expect(await inside(dialog), `pulsación ${i + 1}`).toBe(true);
      }
      const { violations } = await new AxeBuilder({ page }).include('dialog[open]').analyze();
      expect(violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')
        .map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([]);

      await page.keyboard.press('Escape');
      await expect(dialog).toHaveCount(0);
      await expect(trigger).toBeFocused();
    });
  }
}

test('con cambios sin guardar, Escape pide confirmación', async ({ page, baseURL }) => {
  await mockApp(page, baseURL!, {
    '/api/bi/dashboards': { dashboards: [dashboard] },
    '/api/bi/dashboards/informe': { dashboard },
  });
  await page.goto('/d/informe');
  await page.getByRole('button', { name: 'Añadir Tarjeta' }).click();
  const dialog = page.getByRole('dialog', { name: 'Nueva Tarjeta / Reporte' });
  await dialog.getByLabel('Título de la Tarjeta *').fill('Borrador');
  page.once('dialog', (confirmation) => confirmation.dismiss());
  await page.keyboard.press('Escape');
  await expect(dialog).toBeVisible();
  page.once('dialog', (confirmation) => confirmation.accept());
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
});
