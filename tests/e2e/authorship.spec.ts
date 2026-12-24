import { expect, test, type Page } from '@playwright/test';

const at = '2026-01-02T15:04:00.000Z';

async function openRecord(page: Page, baseURL: string, extra: Record<string, unknown>, phone: boolean) {
  const record = { id: 'fila-1', order: '1', _version: 1, _content: null, 'Código': 'PRUEBA-1', ...extra };
  await page.route('**/*', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== new URL(baseURL).origin) return route.abort();
    if (request.isNavigationRequest()) return route.continue({ url: baseURL + '/' });
    if (!url.pathname.startsWith('/api/')) return route.continue();
    const data: Record<string, unknown> = {
      '/api/v1/auth/me': { role: 'member', name: 'Prueba', email: 'usuario@example.test' },
      '/api/database/tables': [{ id: 'tabla', legacyId: 865, name: 'Pedidos' }],
      '/api/database/tables/865': { id: 'tabla', legacyId: 865, name: 'Pedidos' },
      '/api/database/fields/table/865': [{ id: 'f-code', name: 'Código', type: 'text', isPrimary: true }],
      '/api/database/rows/table/865': { results: [record] },
      '/api/database/rows/table/865/fila-1': record,
    };
    return route.fulfill({ json: data[url.pathname] ?? [], headers: { 'X-Workspace-Role': 'editor' } });
  });
  await page.goto('/t/865');
  await page.getByRole('button', { name: phone ? /PRUEBA-1/ : 'Abrir registro' }).click();
}

const devices = [
  { name: 'teléfono', width: 390, height: 844 },
  { name: 'tableta', width: 820, height: 1180 },
  { name: 'web', width: 1280, height: 800 },
];

for (const device of devices) {
  const phone = device.name === 'teléfono';

  test(`un registro sin autor lo dice, en ${device.name}`, async ({ page, baseURL }) => {
    await page.setViewportSize(device);
    await openRecord(page, baseURL!, {}, phone);
    for (const title of ['Creado por', 'Modificado por']) {
      await expect(page.getByRole('group', { name: title })).toContainText('Sin registro de autor');
    }
    await expect(page.getByText(/Antigravity|Gemini|14:20|15:10/)).toHaveCount(0);
  });

  test(`el autor real aparece con su tipo y sin correo, en ${device.name}`, async ({ page, baseURL }) => {
    await page.setViewportSize(device);
    await openRecord(page, baseURL!, {
      _created_by: 'human:ana@example.test', _created_at: at,
      _actor_lineage: { updatedBy: { actor: 'n8n', name: 'Flujo de pedidos', timestamp: at } },
    }, phone);
    const created = page.getByRole('group', { name: 'Creado por' });
    await expect(created).toContainText('ana · Persona');
    await expect(created).not.toContainText('@');
    await expect(created.locator('time')).toHaveAttribute('datetime', at);
    await expect(page.getByRole('group', { name: 'Modificado por' })).toContainText('Flujo de pedidos · Integración');
    await created.scrollIntoViewIfNeeded();
    await test.info().attach(`autoria-${device.name}`, { body: await page.screenshot(), contentType: 'image/png' });
  });
}
