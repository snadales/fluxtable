import { expect, test, type Page } from '@playwright/test';

async function openRecord(page: Page, baseURL: string, store: { note: string | null; offline: boolean }) {
  await page.route('**/*', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== new URL(baseURL).origin) return route.abort();
    if (request.isNavigationRequest()) return route.continue({ url: baseURL + '/' });
    if (!url.pathname.startsWith('/api/')) return route.continue();
    const row = () => ({ id: 'fila-1', order: '1', _version: 1, _content: store.note, 'Código': 'PRUEBA-1' });
    if (request.method() === 'PATCH') {
      if (store.offline) return route.abort();
      store.note = request.postDataJSON()._content;
      return route.fulfill({ json: row() });
    }
    const data: Record<string, unknown> = {
      '/api/v1/auth/me': { role: 'member', name: 'Prueba', email: 'usuario@example.test' },
      '/api/database/tables': [{ id: 'tabla', legacyId: 865, name: 'Pedidos' }],
      '/api/database/tables/865': { id: 'tabla', legacyId: 865, name: 'Pedidos' },
      '/api/database/fields/table/865': [{ id: 'f-code', name: 'Código', type: 'text', isPrimary: true }],
      '/api/database/rows/table/865': { results: [row()] },
    };
    return route.fulfill({ json: data[url.pathname] ?? [], headers: { 'X-Workspace-Role': 'editor' } });
  });
  await page.goto('/t/865?r=fila-1');
}

test('la nota se guarda y sigue al recargar; sin notas no hay texto inventado', async ({ page, baseURL }) => {
  const store = { note: null as string | null, offline: false };
  await openRecord(page, baseURL!, store);
  const notes = page.getByRole('textbox', { name: 'Notas y bitácora' });
  await expect(notes).toHaveValue('');
  await notes.fill('Llamar el lunes');
  await expect(page.getByRole('status', { name: 'Estado de las notas' })).toHaveText('Guardado');
  await page.reload();
  await expect(notes).toHaveValue('Llamar el lunes');
});

test('sin red avisa, conserva el texto y no cierra el registro', async ({ page, baseURL }) => {
  const store = { note: null as string | null, offline: true };
  await openRecord(page, baseURL!, store);
  const notes = page.getByRole('textbox', { name: 'Notas y bitácora' });
  await notes.fill('No perder');
  await page.getByRole('button', { name: 'Cerrar registro' }).click();
  await expect(page.getByRole('status', { name: 'Estado de las notas' })).toContainText('No se guardó');
  await expect(notes).toHaveValue('No perder');

  store.offline = false;
  await page.getByRole('button', { name: 'Reintentar' }).click();
  await expect(page.getByRole('status', { name: 'Estado de las notas' })).toHaveText('Guardado');
});
