import { expect, test, type Page } from '@playwright/test';

const row = () => ({ id: 'fila-1', order: '1', _version: 1, _content: null, 'Código': 'PRUEBA-1', Cantidad: 5, Estado: 'Nuevo' });

async function openGrid(page: Page, baseURL: string, sent: Record<string, unknown>[]) {
  const record = row();
  await page.route('**/*', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== new URL(baseURL).origin) return route.abort();
    if (request.isNavigationRequest()) return route.continue({ url: baseURL + '/' });
    if (!url.pathname.startsWith('/api/')) return route.continue();
    if (request.method() === 'PATCH') {
      const { version: _version, textos_vistos: _seen, ...changes } = request.postDataJSON();
      sent.push(changes);
      Object.assign(record, changes, { _version: record._version + 1 });
      return route.fulfill({ json: record });
    }
    const data: Record<string, unknown> = {
      '/api/v1/auth/me': { role: 'member', name: 'Prueba', email: 'usuario@example.test' },
      '/api/database/tables': [{ id: 'tabla', legacyId: 865, name: 'Pedidos' }],
      '/api/database/tables/865': { id: 'tabla', legacyId: 865, name: 'Pedidos' },
      '/api/database/fields/table/865': [
        { id: 'f-code', name: 'Código', type: 'text', isPrimary: true },
        { id: 'f-qty', name: 'Cantidad', type: 'number' },
        { id: 'f-state', name: 'Estado', type: 'text' },
      ],
      '/api/database/rows/table/865': { results: [record] },
      '/api/database/rows/table/865/fila-1': record,
    };
    return route.fulfill({ json: data[url.pathname] ?? [], headers: { 'X-Workspace-Role': 'editor' } });
  });
  await page.goto('/t/865');
}

const cell = (page: Page, column: number) => page.locator(`[data-cell="0:${column}"]`);
const editor = (page: Page, name: string) => page.getByRole('grid').getByRole('textbox', { name });
const panel = (page: Page) => page.getByRole('textbox', { name: 'Notas y bitácora' });

test('doble clic edita en la celda sin abrir el panel', async ({ page, baseURL }) => {
  await openGrid(page, baseURL!, []);
  await cell(page, 2).dblclick();
  await expect(editor(page, 'Estado')).toBeFocused();
  await expect(panel(page)).toHaveCount(0);
  await test.info().attach('celda-en-edicion', { body: await page.screenshot(), contentType: 'image/png' });
});

test('entrar y salir sin cambiar no envía nada; Enter guarda una vez; Escape cancela', async ({ page, baseURL }) => {
  const sent: Record<string, unknown>[] = [];
  await openGrid(page, baseURL!, sent);
  await cell(page, 2).dblclick();
  await page.keyboard.press('Enter');
  await cell(page, 1).dblclick();
  await cell(page, 0).click();
  await expect(page.getByRole('grid').getByRole('spinbutton')).toHaveCount(0);

  await cell(page, 2).dblclick();
  await editor(page, 'Estado').fill('Descartado');
  await page.keyboard.press('Escape');
  await expect(cell(page, 2)).toHaveText('Nuevo');
  expect(sent).toEqual([]);

  await cell(page, 2).focus();
  await page.keyboard.press('Enter');
  await editor(page, 'Estado').fill('Enviado');
  await page.keyboard.press('Enter');
  await expect(cell(page, 2)).toHaveText('Enviado');
  await expect.poll(() => sent).toEqual([{ Estado: 'Enviado' }]);
});

for (const way of ['botón', 'espacio'] as const) {
  test(`el panel se abre con ${way}`, async ({ page, baseURL }) => {
    await openGrid(page, baseURL!, []);
    if (way === 'botón') await page.getByRole('button', { name: 'Abrir registro 1' }).click();
    else {
      await cell(page, 2).focus();
      await page.keyboard.press('Space');
    }
    await expect(panel(page)).toBeVisible();
  });
}

test.describe('tableta táctil', () => {
  test.use({ viewport: { width: 820, height: 1180 }, hasTouch: true });

  test('un toque selecciona, el segundo edita y el botón abre el panel', async ({ page, baseURL }) => {
    const sent: Record<string, unknown>[] = [];
    await openGrid(page, baseURL!, sent);
    await cell(page, 2).tap();
    await expect(cell(page, 2)).toHaveAttribute('aria-selected', 'true');
    await expect(editor(page, 'Estado')).toHaveCount(0);
    await cell(page, 2).tap();
    await expect(editor(page, 'Estado')).toBeFocused();
    await test.info().attach('celda-en-edicion-tableta', { body: await page.screenshot(), contentType: 'image/png' });
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Abrir registro 1' }).tap();
    await expect(panel(page)).toBeVisible();
    expect(sent).toEqual([]);
  });
});
