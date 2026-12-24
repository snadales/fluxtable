import type { Page, Route } from '@playwright/test';

export const WIDTHS = [390, 820, 1280];

type Reply = unknown | ((route: Route) => unknown);

/**
 * Aplicación completa con datos sintéticos: ninguna solicitud sale de la prueba.
 * `replies` agrega o reemplaza respuestas por ruta de API.
 */
export async function mockApp(page: Page, baseURL: string, replies: Record<string, Reply> = {}) {
  await page.route('**/*', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== new URL(baseURL).origin) return route.abort();
    if (request.isNavigationRequest()) return route.continue({ url: baseURL + '/' });
    if (!url.pathname.startsWith('/api/')) return route.continue();
    const table = { id: 'tabla', legacyId: 865, name: 'Pedidos' };
    const base = { id: 'base', name: 'Módulo de prueba', tables: [table] };
    const data: Record<string, Reply> = {
      '/api/v1/auth/me': { role: 'admin', name: 'Prueba', email: 'usuario@example.test' },
      '/api/database/workspaces': [{ id: 'ws', name: 'Prueba', role: 'owner', bases: [base], membersCount: 1 }],
      '/api/database/tables': [table],
      '/api/database/tables/865': { ...table, base },
      '/api/database/fields/table/865': [{ id: 'f-code', name: 'Código', type: 'text', isPrimary: true }],
      '/api/database/rows/table/865': { results: [] },
      ...replies,
    };
    const reply = data[url.pathname];
    if (typeof reply === 'function') return (reply as (r: Route) => unknown)(route);
    return route.fulfill({ json: reply ?? [], headers: { 'X-Workspace-Role': 'owner' } });
  });
}
