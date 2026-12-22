import { test, expect } from '@playwright/test';

test('la vista pública inválida responde 404 sin login, rastreo ni caché', async ({ request }) => {
  for (const path of ['/p/invalido', '/p/d/invalido', '/api/public/d/invalido/cards/tarjeta', '/api/public/views/invalido', '/api/public/attachments/invalido']) {
    const response = await request.get(path);
    expect(response.status()).toBe(404);
    expect(response.headers()['referrer-policy']).toBe('no-referrer');
    expect(response.headers()['x-robots-tag']).toBe('noindex, nofollow');
    expect(response.headers()['cache-control']).toContain('no-store');
    expect((await request.post(path)).status()).toBe(401);
  }
});

test('publica solo las tarjetas elegidas y permite revocar desde el dashboard', async ({ page, baseURL }) => {
  const dashboard = { id: 'informe', name: 'Ventas', code: 'D1', access: { canPublish: true }, cards: [], tabs: [] };
  const selection = { id: 'indicador', revision: 'revision' };
  let posted: unknown;
  await page.route('**/*', async route => {
    const req = route.request();
    const { pathname, origin } = new URL(req.url());
    if (origin !== baseURL) return route.abort();
    if (req.isNavigationRequest()) return route.continue({ url: baseURL + '/' });
    if (!pathname.startsWith('/api/')) return route.continue();
    if (pathname === '/api/bi/dashboards/informe/public') {
      if (req.method() === 'POST') {
        posted = req.postDataJSON();
        return route.fulfill({ status: 201, json: { url: '/p/d/ejemplo', link: {
          id: 'enlace', settings: { cards: [selection] }, createdAt: new Date().toISOString(), hits: 0,
        } } });
      }
      if (req.method() === 'DELETE') return route.fulfill({ status: 204 });
      return route.fulfill({ json: { links: [], excluded: 1, cards: [
        { ...selection, name: 'Facturación', table: 'Pedidos' }, { id: 'otra', name: 'Otra', table: 'Inventario' },
      ] } });
    }
    const data: Record<string, unknown> = {
      '/api/v1/auth/me': { role: 'member', name: 'Prueba', email: 'usuario@example.test' },
      '/api/bi/dashboards': { dashboards: [dashboard] },
      '/api/bi/dashboards/informe': { dashboard },
    };
    return route.fulfill({ json: data[pathname] ?? [] });
  });
  await page.goto('/d/informe');
  await page.getByRole('button', { name: 'Enlaces públicos' }).click();
  const dialog = page.getByRole('dialog');
  const create = dialog.getByRole('button', { name: 'Crear enlace público' });
  await expect(create).toBeDisabled();
  await expect(dialog.getByText(/Solo se aplican los filtros guardados/)).toBeVisible();
  await dialog.getByRole('checkbox', { name: /Facturación.*Pedidos/ }).check();
  await dialog.getByLabel('Caducidad').selectOption('7');
  await create.click();
  await expect(dialog.getByLabel('Enlace público', { exact: true })).toHaveValue(baseURL + '/p/d/ejemplo');
  expect(posted).toEqual({ cards: [selection], expiresInDays: 7 });
  page.once('dialog', confirmation => confirmation.accept());
  await dialog.getByRole('button', { name: 'Revocar' }).click();
  await expect(dialog.getByText('Enlace revocado.')).toBeVisible();
  await expect(dialog.getByLabel('Enlace público', { exact: true })).toHaveCount(0);
});
