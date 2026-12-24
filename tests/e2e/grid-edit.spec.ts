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

test('«abc» en un número deja la celda en edición, sin borrar el valor; Escape cancela', async ({ page, baseURL }) => {
  const sent: Record<string, unknown>[] = [];
  await openGrid(page, baseURL!, sent);
  await cell(page, 1).dblclick();
  await editor(page, 'Cantidad').fill('abc');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('grid').getByRole('alert')).toHaveText('Escribe un número válido');
  await expect(editor(page, 'Cantidad')).toHaveAttribute('aria-invalid', 'true');
  await test.info().attach('numero-invalido', { body: await page.screenshot(), contentType: 'image/png' });
  await page.keyboard.press('Escape');
  await expect(cell(page, 1)).toHaveText('5');
  expect(sent).toHaveLength(0);
});

test('un número válido con coma se guarda como número', async ({ page, baseURL }) => {
  const sent: Record<string, unknown>[] = [];
  await openGrid(page, baseURL!, sent);
  await cell(page, 1).dblclick();
  await editor(page, 'Cantidad').fill('7,5');
  await page.keyboard.press('Enter');
  await expect.poll(() => sent).toEqual([{ Cantidad: 7.5 }]);
});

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
  // El foco vuelve a la celda en el siguiente cuadro; si se sigue antes, cierra el editor que se abra.
  await expect(cell(page, 2)).toBeFocused();
  await cell(page, 1).dblclick();
  await cell(page, 0).click();
  await expect(page.getByRole('grid').getByRole('textbox')).toHaveCount(0);

  await cell(page, 2).dblclick();
  await editor(page, 'Estado').fill('Descartado');
  await page.keyboard.press('Escape');
  await expect(cell(page, 2)).toBeFocused();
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

for (const device of [{ name: 'tableta', width: 820, height: 1180 }, { name: 'web', width: 1280, height: 800 }]) {
  test(`el mensaje de valor inválido se ve en ${device.name}`, async ({ page, baseURL }) => {
    await page.setViewportSize(device);
    await openGrid(page, baseURL!, []);
    await cell(page, 1).dblclick();
    await editor(page, 'Cantidad').fill('abc');
    await page.keyboard.press('Enter');
    await expect(page.getByRole('grid').getByRole('alert')).toBeVisible();
    await test.info().attach(`invalido-${device.name}`, { body: await page.screenshot(), contentType: 'image/png' });
  });
}

test('en teléfono, texto inválido en un número muestra el motivo y no guarda', async ({ page, baseURL }) => {
  const sent: Record<string, unknown>[] = [];
  await page.setViewportSize({ width: 390, height: 844 });
  await openGrid(page, baseURL!, sent);
  await page.getByRole('button', { name: /PRUEBA-1/ }).click();
  const field = page.getByRole('spinbutton', { name: 'Cantidad' });
  await field.fill('');
  await field.pressSequentially('1e');
  await field.blur();
  await expect(page.getByRole('alert').filter({ hasText: 'Escribe un número válido' })).toBeVisible();
  await test.info().attach('invalido-telefono', { body: await page.screenshot(), contentType: 'image/png' });
  await field.press('Escape');
  await expect(field).toHaveValue('5');
  expect(sent).toHaveLength(0);
});
