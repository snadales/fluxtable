import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

const metrics = (empty: boolean) => ({
  generatedAt: '2027-01-15T15:00:00.000Z',
  totals: empty ? { users: 0, workspaces: 0, modules: 0, tables: 0, records: 0 }
    : { users: 3, workspaces: 2, modules: 4, tables: 7, records: 1234 },
  newUsers: empty ? { last24h: 0, last7d: 0, last30d: 0 } : { last24h: 0, last7d: 1, last30d: 2 },
  activity: empty ? [] : Array.from({ length: 30 }, (_, i) => (
    { date: new Date(Date.UTC(2026, 11, 17 + i)).toISOString().slice(0, 10), edits: (i * 7) % 11 })),
  workspaces: empty ? [] : [{ id: 'a', name: 'Ventas de ejemplo', members: ['ana@example.test'], modules: 3,
    records: 1200, storageBytes: 2_500_000, createdAt: '2027-01-02T12:00:00.000Z' }],
});

async function open(page: Page, baseURL: string, mode: 'datos' | 'vacio' | 'error') {
  await page.route('**/*', async route => {
    const { pathname, origin } = new URL(route.request().url());
    if (origin !== baseURL) return route.abort();
    if (route.request().isNavigationRequest()) return route.continue({ url: baseURL + '/' });
    if (!pathname.startsWith('/api/')) return route.continue();
    if (pathname === '/api/admin/metrics') {
      return mode === 'error' ? route.fulfill({ status: 500, json: {} }) : route.fulfill({ json: metrics(mode === 'vacio') });
    }
    if (pathname === '/api/admin/users') {
      return route.fulfill({ json: [{ id: 'u', email: 'ana@example.test', name: 'Ana', role: 'superadmin',
        workspaces: [], signedUp: '2027-01-02T12:00:00.000Z', isActive: true }] });
    }
    if (pathname === '/api/v1/auth/me') {
      return route.fulfill({ json: { role: 'superadmin', name: 'Prueba', email: 'admin@example.test' } });
    }
    const table = { id: 'tabla', legacyId: 865, name: 'Pedidos' };
    if (pathname === '/api/database/tables') return route.fulfill({ json: [table] });
    if (pathname === '/api/database/tables/865') return route.fulfill({ json: table });
    if (pathname === '/api/database/rows/table/865') return route.fulfill({ json: { results: [] } });
    return route.fulfill({ json: [] });
  });
  // La cabecera de una tabla es la que ofrece el menú de usuario en los tres tamaños.
  await page.goto('/t/865');
  await page.getByRole('button', { name: 'Menú de usuario' }).click();
  await page.getByText('Administración', { exact: true }).click();
  return page.getByRole('dialog', { name: 'Ajustes de administración' });
}

for (const [device, width, height] of [['iphone', 390, 844], ['ipad', 820, 1180], ['web', 1280, 800]] as const) {
  for (const mode of ['datos', 'vacio', 'error'] as const) {
    test(`panel de administración ${mode} en ${device}`, async ({ page, baseURL }, info) => {
      await page.setViewportSize({ width, height });
      const dialog = await open(page, baseURL!, mode);
      if (mode === 'error') {
        await expect(dialog.getByRole('alert')).toHaveText('No se pudieron cargar los datos.');
        await expect(dialog.getByRole('region', { name: 'Totales' })).toHaveCount(0);
      } else {
        const totals = dialog.getByRole('region', { name: 'Totales' });
        await expect(totals).toContainText(mode === 'vacio' ? 'Usuarios0' : 'Registros1.234');
        await expect(dialog.getByRole('status')).toContainText('Actualizado:');
        if (mode === 'vacio') await expect(dialog.getByText('Sin actividad en el período')).toBeVisible();
      }
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      const { violations } = await new AxeBuilder({ page }).include('[role="dialog"]').withTags(['wcag2a', 'wcag2aa']).analyze();
      expect(violations.filter(v => ['serious', 'critical'].includes(v.impact ?? '')).map(v => v.id)).toEqual([]);
      await page.screenshot({ path: info.outputPath(`admin-${mode}-${device}.png`) });
    });
  }
}
