import { expect, test, type Page } from '@playwright/test';

async function openRecord(page: Page, baseURL: string, row: Record<string, any>) {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route('**/*', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== new URL(baseURL).origin) return route.abort();
    if (request.isNavigationRequest()) return route.continue({ url: baseURL + '/' });
    if (!url.pathname.startsWith('/api/')) return route.continue();
    if (request.method() === 'PATCH') {
      const { version, textos_vistos, ...changes } = request.postDataJSON();
      if (version !== row._version) return route.fulfill({ status: 409, json: { error: 'CONFLICT_OPTIMISTIC_LOCK' } });
      Object.assign(row, changes, { _version: row._version + 1 });
      return route.fulfill({ json: row });
    }
    const data: Record<string, unknown> = {
      '/api/v1/auth/me': { role: 'member', name: 'Prueba', email: 'usuario@example.test' },
      '/api/database/tables': [{ id: 'tabla', legacyId: 865, name: 'Pedidos' }],
      '/api/database/tables/865': { id: 'tabla', legacyId: 865, name: 'Pedidos' },
      '/api/database/fields/table/865': [
        { id: 'f-code', name: 'Código', type: 'text', isPrimary: true },
        { id: 'f-state', name: 'Estado', type: 'text' },
      ],
      '/api/database/rows/table/865': { results: [row] },
      '/api/database/rows/table/865/fila-1': row,
    };
    return route.fulfill({ json: data[url.pathname] ?? [], headers: { 'X-Workspace-Role': 'editor' } });
  });
  await page.goto('/t/865?r=fila-1');
}
const fresh = () => ({ id: 'fila-1', order: '1', _version: 1, _content: null, 'Código': 'PRUEBA-1', Estado: 'Nuevo' });

async function write(page: Page, label: string, value: string) {
  const field = page.getByRole('textbox', { name: label, exact: true });
  await field.fill(value);
  await field.blur();
}

test('dos sesiones en la misma celda: la segunda ve ambos valores y elige', async ({ browser, baseURL }) => {
  const row = fresh();
  const first = await (await browser.newContext({ baseURL })).newPage();
  const second = await (await browser.newContext({ baseURL })).newPage();
  await openRecord(first, baseURL!, row);
  await openRecord(second, baseURL!, row);
  await expect(second.getByRole('textbox', { name: 'Estado', exact: true })).toHaveValue('Nuevo');

  await write(first, 'Estado', 'Enviado');
  await expect.poll(() => row.Estado).toBe('Enviado');
  await write(second, 'Estado', 'Anulado');

  const dialog = second.getByRole('dialog', { name: 'Otra persona cambió este dato' });
  await expect(dialog).toContainText('Anulado');
  await expect(dialog).toContainText('Enviado');
  await dialog.getByRole('button', { name: 'Conservar el mío' }).click();
  await expect.poll(() => row.Estado).toBe('Anulado');
  await expect(dialog).toBeHidden();
});

test('celdas distintas de la misma fila se guardan sin aviso; cerrar usa el actual', async ({ browser, baseURL }) => {
  const row = fresh();
  const first = await (await browser.newContext({ baseURL })).newPage();
  const second = await (await browser.newContext({ baseURL })).newPage();
  await openRecord(first, baseURL!, row);
  await openRecord(second, baseURL!, row);
  await expect(second.getByRole('textbox', { name: 'Estado', exact: true })).toHaveValue('Nuevo');

  await write(first, 'Estado', 'Enviado');
  await expect.poll(() => row.Estado).toBe('Enviado');
  await write(second, 'Código', 'PRUEBA-2');
  await expect.poll(() => row['Código']).toBe('PRUEBA-2');
  await expect(second.getByRole('textbox', { name: 'Estado', exact: true })).toHaveValue('Enviado');
  await expect(second.getByRole('dialog', { name: 'Otra persona cambió este dato' })).toHaveCount(0);

  await write(first, 'Estado', 'Entregado');
  // La primera sesión está atrasada en «Código», pero edita otra celda: tampoco hay aviso.
  await expect.poll(() => row.Estado).toBe('Entregado');
  await write(second, 'Estado', 'Anulado');
  const dialog = second.getByRole('dialog', { name: 'Otra persona cambió este dato' });
  await expect(dialog).toBeVisible();
  await second.keyboard.press('Escape');
  await expect(second.getByRole('textbox', { name: 'Estado', exact: true })).toHaveValue('Entregado');
  expect(row.Estado).toBe('Entregado');
});
