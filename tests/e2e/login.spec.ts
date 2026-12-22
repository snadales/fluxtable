import { expect, test } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

test('muestra el acceso en español y permite navegar con teclado', async ({ page, baseURL }) => {
  // Evitar que la prueba dependa de fuentes, OAuth u otros servicios externos.
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url());
    return url.origin === baseURL ? route.continue() : route.abort();
  });
  await page.goto('/login');
  await expect(page.locator('html')).toHaveAttribute('lang', 'es');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'Continuar con Google' })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.getByLabel('Correo Electrónico')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.getByLabel('Contraseña')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'Entrar a la Base' })).toBeFocused();

  const { violations } = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(violations.filter(({ impact }) => impact === 'serious' || impact === 'critical')).toEqual([]);
});

test('la API de tablas exige autenticación', async ({ request }) => {
  const response = await request.get('/api/database/tables');
  expect(response.status()).toBe(401);
  expect(await response.json()).toMatchObject({ error: 'UNAUTHORIZED' });
});
