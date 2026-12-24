import { test, expect } from '@playwright/test';

for (const path of ['/t/865/v/ventas?r=fila', '/d/informe?tab=2', '/?dashboard=D003&tab=2']) {
  test('conserva el destino sin sesión ' + path, async ({ request }) => {
    const res = await request.get(path, { maxRedirects: 0 });
    expect(res.status()).toBe(307);
    const login = new URL(res.headers().location);
    expect(login.pathname).toBe('/login');
    expect(login.searchParams.get('next')).toBe(path);
  });
}

test('restaura vistas, búsquedas, registros y pestañas al navegar', async ({ page, baseURL, context, browserName }) => {
  if (browserName === 'chromium') {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  } else {
    // WebKit no permite conceder el portapapeles: se sustituye por uno en memoria.
    await context.addInitScript(() => {
      let texto = '';
      Object.defineProperty(navigator, 'clipboard', { value: {
        writeText: async (valor: string) => { texto = valor; },
        readText: async () => texto,
      } });
    });
  }
  const table = { id: 'tabla', legacyId: 865, name: 'Pedidos' };
  const dashboard = { id: 'informe', code: 'D003', name: 'Informe mensual', cards: [],
    tabs: [{ id: 'a', name: 'Resumen anual' }, { id: 'b', name: 'Detalle mensual' }] };
  // Entregar el mismo shell de la raíz con APIs sintéticas, sin sesión ni conexión a PostgreSQL.
  await page.route('**/*', async route => {
    const { pathname, origin } = new URL(route.request().url());
    if (origin !== baseURL) return route.abort();
    if (route.request().isNavigationRequest()) return route.continue({ url: baseURL + '/' });
    if (!pathname.startsWith('/api/')) return route.continue();
    const data: Record<string, unknown> = {
      '/api/v1/auth/me': { role: 'member', name: 'Prueba', email: 'usuario@example.test' },
      '/api/database/tables': [table],
      '/api/database/tables/865': table,
      '/api/database/views/table/865': [{ id: 'ventas', name: 'Ventas recientes', config: { filters: [], sorts: [], hiddenFieldIds: [] } }],
      '/api/database/fields/table/865': [{ id: 'cliente', name: 'Cliente', type: 'text' }],
      '/api/database/rows/table/865': { results: [{ id: 'fila', Cliente: 'María' }] },
      '/api/bi/dashboards': { dashboards: [dashboard] },
      '/api/bi/dashboards/informe': { dashboard },
    };
    return route.fulfill({ json: data[pathname] ?? [], headers: { 'X-Workspace-Role': 'editor' } });
  });
  await page.goto('/t/865/v/ventas?r=fila&q=Mar&f=incorrecto');
  await expect(page.getByText(/Se ignoraron los filtros/)).toBeVisible();
  await expect(page.getByLabel('Buscar registros')).toHaveValue('Mar');
  await expect(page.getByText('Ventas recientes', { exact: true })).toBeVisible();
  await expect(page).toHaveURL(/ventas\?r=fila&q=Mar$/);
  await page.getByLabel('Cerrar registro').click();
  await expect(page).toHaveURL(/ventas\?q=Mar$/);
  await page.getByLabel('Buscar registros').fill('María');
  await expect(page).toHaveURL(/ventas\?q=Mar%C3%ADa$/);
  await page.getByRole('button', { name: 'Copiar enlace' }).click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(page.url());
  await page.goBack();
  await expect(page.getByLabel('Cerrar registro')).toBeVisible();
  await page.goForward();
  await expect(page.getByLabel('Buscar registros')).toHaveValue('María');
  await page.getByText('Ventas recientes', { exact: true }).click();
  await page.getByText('Todos los Servicios', { exact: true }).click();
  await expect(page).toHaveURL(/\/t\/865\/v\/grid$/);
  await page.goBack();
  await expect(page.getByText('Ventas recientes', { exact: true })).toBeVisible();
  await page.keyboard.press('Control+k');
  await page.getByRole('button', { name: 'Dashboard · Informe mensual' }).click();
  await expect(page).toHaveURL(/\/d\/informe\?tab=1$/);
  await page.getByText('Detalle mensual', { exact: true }).click();
  await expect(page).toHaveURL(/\/d\/informe\?tab=2$/);
  await page.reload();
  await expect(page.getByText('Detalle mensual', { exact: true })).toBeVisible();
  await expect(page).toHaveURL(/\/d\/informe\?tab=2$/);
  await page.goBack();
  await expect(page).toHaveURL(/\/d\/informe\?tab=1$/);
  await page.goto('/t/865/v/eliminada');
  await expect(page.getByText(/Vista no disponible/)).toBeVisible();
  await expect(page).toHaveURL(/\/t\/865\/v\/grid$/);
  await page.getByRole('button', { name: 'Vista', exact: true }).click();
  await expect(page.getByText('Altura de Fila', { exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByText('Altura de Fila', { exact: true })).toBeHidden();
});
