import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

test('manifest e icono para instalar en iOS', async ({ request }) => {
  const response = await request.get('/manifest.webmanifest');
  expect(response.ok()).toBeTruthy();
  expect(await response.json()).toMatchObject({ display: 'standalone', start_url: '/', lang: 'es' });
  expect((await request.get('/apple-touch-icon.png')).headers()['content-type']).toContain('image/png');
  expect((await request.get('/sw.js')).ok()).toBeTruthy();
});

for (const width of [390, 820, 1280]) {
  test(`tabla responsive y accesible a ${width}px`, async ({ page, baseURL }) => {
    await page.setViewportSize({ width, height: 844 });
    const table = { id: 'tabla', legacyId: 865, name: 'Pedidos' };
    let saved: unknown;
    await page.route('**/*', async route => {
      const { pathname, origin } = new URL(route.request().url());
      if (origin !== baseURL) return route.abort();
      if (route.request().isNavigationRequest()) return pathname === '/login' ? route.continue() : route.continue({ url: baseURL + '/' });
      if (!pathname.startsWith('/api/')) return route.continue();
      if (pathname.endsWith('/fila') && route.request().method() === 'PATCH') {
        saved = route.request().postDataJSON();
        return route.fulfill({ json: {} });
      }
      const data: Record<string, unknown> = {
        '/api/v1/auth/me': { role: 'member', name: 'Prueba', email: 'usuario@example.test' },
        '/api/database/tables': [table],
        '/api/database/tables/865': table,
        '/api/database/views/table/865': [],
        '/api/database/fields/table/865': [{ id: 'cliente', name: 'Cliente', type: 'text', isPrimary: true }],
        '/api/database/rows/table/865': { results: [{ id: 'fila', Cliente: 'María' }] },
      };
      return route.fulfill({ json: data[pathname] ?? [], headers: { 'X-Workspace-Role': 'editor' } });
    });
    await page.goto('/t/865');
    await expect(page.getByLabel('Buscar registros')).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    if (width === 390) {
      await page.getByRole('button', { name: 'María' }).click();
      const field = page.getByRole('textbox', { name: 'Cliente', exact: true });
      await field.fill('Ana');
      await field.blur();
      await expect.poll(() => saved).toEqual({ Cliente: 'Ana' });
      await page.getByLabel('Cerrar registro').click();
      await expect(page.getByRole('button', { name: 'Ana' })).toBeVisible();
    } else {
      const grid = page.getByRole('grid', { name: 'Registros de la tabla' });
      await expect(grid).toBeVisible();
      await grid.getByRole('gridcell', { name: 'María', exact: true }).focus();
      await page.keyboard.press('Tab');
      await expect(grid.getByRole('gridcell', { name: 'María', exact: true })).not.toBeFocused();
    }
    const filter = page.getByRole('button', { name: 'Filtro', exact: true });
    if (width <= 820) {
      const box = await filter.boundingBox();
      expect(box!.height).toBeGreaterThanOrEqual(44);
      expect(box!.width).toBeGreaterThanOrEqual(44);
    }
    await filter.click();
    await expect(page.getByRole('dialog', { name: 'Filtros de vista' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(filter).toBeFocused();
    const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
    expect(results.violations.filter(v => ['serious', 'critical'].includes(v.impact ?? ''))).toEqual([]);
    if (width === 390) {
      await page.evaluate(async () => {
        localStorage.setItem('view:prueba:draft', '{}');
        await caches.open('fluxtable-shell-v1');
      });
      await page.getByRole('button', { name: 'Menú de usuario' }).click();
      await page.getByText('Cerrar sesión', { exact: true }).click();
      await expect(page).toHaveURL(/\/login$/);
      expect(await page.evaluate(() => localStorage.getItem('view:prueba:draft'))).toBeNull();
      expect(await page.evaluate(() => caches.keys())).toEqual([]);
    }
  });
}
