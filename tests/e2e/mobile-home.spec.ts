import { expect, test, type Page } from '@playwright/test';
import { mockApp } from './mock-app';

const name = 'Operaciones internacionales de importación y despacho';
const replies = {
  '/api/v1/auth/me': { role: 'superadmin', name: 'Prueba', email: 'usuario@example.test' },
  '/api/database/workspaces': [{ id: 'ws', name, role: 'owner', membersCount: 3, bases: [{ id: 'base', name: 'Módulo de prueba', tables: [] }] }],
};

/** Nada se sale de la pantalla ni obliga a desplazar la página o la cabecera en horizontal. */
async function expectFits(page: Page) {
  const overflow = await page.evaluate(() => Array.from(document.querySelectorAll<HTMLElement>('header button, header input, header select, main button'))
    .filter((el) => el.checkVisibility() && (el.getBoundingClientRect().left < 0 || el.getBoundingClientRect().right > innerWidth))
    .map((el) => el.getAttribute('aria-label') ?? el.textContent));
  expect(overflow).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
}

for (const width of [390, 320]) {
  test(`inicio a ${width} px: sin desborde y cada acción se puede tocar`, async ({ page, baseURL }) => {
    await page.setViewportSize({ width, height: 720 });
    await mockApp(page, baseURL!, replies);
    await page.goto('/');
    await expect(page.getByPlaceholder('Buscar base o tabla...')).toBeVisible();
    await expectFits(page);
    await page.getByPlaceholder('Buscar base o tabla...').click();
    await page.getByRole('combobox', { name: 'Filtrar por tipo' }).click({ trial: true });

    const more = page.getByRole('button', { name: 'Más acciones' });
    await more.focus();
    await page.keyboard.press('Enter');
    await page.getByRole('button', { name: 'Crear workspace' }).click({ trial: true });
    await page.keyboard.press('Escape');
    await expect(more).toBeFocused();
    await expect(more).toHaveAttribute('aria-expanded', 'false');

    await page.getByRole('button', { name: `Opciones del espacio ${name}` }).click();
    for (const action of ['Nuevo Módulo', 'Ajustes', 'Miembros', 'Ver papelera']) {
      await page.getByRole('button', { name: action, exact: true }).click({ trial: true });
    }
    await expectFits(page);
  });
}

test('a 820 px la cabecera y la tarjeta conservan los botones visibles', async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 820, height: 1000 });
  await mockApp(page, baseURL!, replies);
  await page.goto('/');
  for (const action of ['Crear workspace', 'Nuevo Módulo', 'Miembros', 'Ajustes']) {
    await expect(page.getByRole('button', { name: action, exact: true }).first()).toBeVisible();
  }
  // Oculto con display:none: queda fuera del árbol de accesibilidad.
  await expect(page.getByRole('button', { name: 'Más acciones' })).toHaveCount(0);
});
