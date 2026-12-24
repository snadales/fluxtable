import type { Page, Route } from '@playwright/test';

const fields = [
  { id: 'f-code', name: 'Código', type: 'text', isPrimary: true },
  { id: 'f-qty', name: 'Cantidad', type: 'number' },
  { id: 'f-amount', name: 'Monto', type: 'currency' },
  { id: 'f-state', name: 'Estado', type: 'select', options: { options: [{ id: 'op-1', value: 'Pendiente' }] } },
  { id: 'f-date', name: 'Entrega', type: 'date' },
  { id: 'f-done', name: 'Listo', type: 'boolean' },
  { id: 'f-progress', name: 'Avance', type: 'progress' },
  { id: 'f-rating', name: 'Nota', type: 'rating' },
];

export async function openTable(
  page: Page,
  baseURL: string,
  sent: unknown[],
  path = '/t/865',
  post?: (route: Route) => Promise<void>,
  columns: Record<string, unknown>[] = fields,
  rows: Record<string, unknown>[] = [],
  views: Record<string, unknown>[] = [],
) {
  await page.route('**/*', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== new URL(baseURL).origin) return route.abort();
    if (request.isNavigationRequest()) return route.continue({ url: baseURL + '/' });
    if (!url.pathname.startsWith('/api/')) return route.continue();
    if (request.method() === 'POST' && url.pathname === '/api/database/rows/table/865') {
      sent.push(request.postDataJSON());
      if (post) return post(route);
      return route.fulfill({ status: 201, json: { id: `nueva-${sent.length}`, order: '0', ...request.postDataJSON() } });
    }
    if (request.method() === 'PATCH') {
      sent.push(request.postDataJSON());
      return route.fulfill({ json: { ...rows[0], ...request.postDataJSON() } });
    }
    const data: Record<string, unknown> = {
      '/api/v1/auth/me': { role: 'member', name: 'Prueba', email: 'usuario@example.test' },
      '/api/database/tables': [{ id: 'tabla', legacyId: 865, name: 'Pedidos' }],
      '/api/database/tables/865': { id: 'tabla', legacyId: 865, name: 'Pedidos' },
      '/api/database/fields/table/865': columns,
      '/api/database/rows/table/865': { results: rows },
      '/api/database/views/table/865': views,
    };
    return route.fulfill({ json: data[url.pathname] ?? [], headers: { 'X-Workspace-Role': 'editor' } });
  });
  await page.goto(path);
}
