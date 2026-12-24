import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';

for (const device of [{ name: 'teléfono', width: 390, height: 844 }, { name: 'tableta', width: 820, height: 1180 }, { name: 'web', width: 1280, height: 800 }]) {
  test(`el CSV de la app trata el texto y conserva los negativos, en ${device.name}`, async ({ page, baseURL }) => {
    const record = { id: 'fila-1', order: '1', _version: 1, _content: null, 'Código': '=1+1', Cantidad: -5, Nota: 'año "uno"' };
    await page.route('**/*', async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin !== new URL(baseURL!).origin) return route.abort();
      if (request.isNavigationRequest()) return route.continue({ url: baseURL + '/' });
      if (!url.pathname.startsWith('/api/')) return route.continue();
      const data: Record<string, unknown> = {
        '/api/v1/auth/me': { role: 'member', name: 'Prueba', email: 'usuario@example.test' },
        '/api/database/tables': [{ id: 'tabla', legacyId: 865, name: 'Pedidos' }],
        '/api/database/tables/865': { id: 'tabla', legacyId: 865, name: 'Pedidos' },
        '/api/database/fields/table/865': [
          { id: 'f-code', name: 'Código', type: 'text', isPrimary: true },
          { id: 'f-qty', name: 'Cantidad', type: 'number' },
          { id: 'f-note', name: 'Nota', type: 'text' },
        ],
        '/api/database/rows/table/865': { results: [record] },
      };
      return route.fulfill({ json: data[url.pathname] ?? [], headers: { 'X-Workspace-Role': 'editor' } });
    });
    await page.setViewportSize(device);
    await page.goto('/t/865');
    await expect(page.getByText('=1+1').first()).toBeVisible();
    await page.locator('button[aria-haspopup="dialog"]:visible', { hasText: /^\s*Más$/ }).click();
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'CSV', exact: true }).click()]);
    const csv = await readFile(await download.path(), 'utf8');
    expect(csv).toBe('\ufeff"Código";"Cantidad";"Nota"\r\n"\'=1+1";"-5";"año ""uno"""\r\n');
    await test.info().attach(`export-${device.name}.csv`, { body: csv, contentType: 'text/csv' });
  });
}
