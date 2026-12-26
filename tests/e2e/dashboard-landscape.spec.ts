import { expect, test, type Page } from '@playwright/test';
import { mockApp } from './mock-app';

// Teléfono horizontal: las tarjetas del dashboard deben verse (snadales/fluxtable#187).
const card = (i: number) => ({ id: `tarjeta-${i}`, code: `K${i}`, name: `Indicador ${i}`, chartType: 'table', sourceType: 'local_baserow',
  queryConfigJson: { tableOrView: 'bi_views.tbl_tareas_00000000', dimensions: [{ field: 'estado', alias: 'Estado' }],
    metrics: [{ aggregation: 'count', alias: 'Total' }] }, visualConfigJson: {} });
const dashboard = { id: 'informe', code: 'D1', name: 'Informe de avance', description: 'Resumen de pedidos',
  cards: [card(1), card(2), card(3)], tabs: [{ id: 'tab-1', name: 'General' }, { id: 'tab-2', name: 'Detalle' }],
  access: { canEdit: true, canShare: true, canPublish: true } };

async function open(page: Page, baseURL: string) {
  await mockApp(page, baseURL, {
    '/api/bi/dashboards': { dashboards: [dashboard] },
    '/api/bi/dashboards/informe': { dashboard: { ...dashboard, cards: dashboard.cards.map((c) => ({ ...c, tabId: 'tab-1' })) } },
    '/api/bi/query': { columns: ['Estado', 'Total'], data: [{ Estado: 'Pendiente', Total: 2 }] },
  });
  await page.goto('/d/informe');
  await expect(page.getByText('Indicador 1').first()).toBeAttached();
}

/** Alto visible (recortado por la pantalla y los contenedores con desplazamiento) de la primera tarjeta. */
const visibleCard = (page: Page) => page.getByText('Indicador 1').first().evaluate((title) => {
  const main = title.closest('main')!.getBoundingClientRect();
  const cell = title.closest('main .grid > div')!.getBoundingClientRect();
  return Math.min(cell.bottom, main.bottom, innerHeight) - Math.max(cell.top, main.top, 0);
});

for (const size of [{ width: 844, height: 390 }, { width: 932, height: 430 }, { width: 844, height: 280 }, { width: 667, height: 375 }]) {
  test.describe(`dashboard en teléfono horizontal ${size.width}×${size.height}`, () => {
    test.use({ viewport: size, hasTouch: true });

    test('se ven las tarjetas y se llega a la última', async ({ page, baseURL }) => {
      await open(page, baseURL!);
      expect(await visibleCard(page)).toBeGreaterThanOrEqual(Math.min(150, size.height * 0.4));
      await expect(page.getByText('Indicador 1').first()).toBeInViewport();
      // El título no queda aplastado por los controles de la tarjeta.
      expect((await page.getByText('Indicador 1').first().boundingBox())!.width).toBeGreaterThanOrEqual(60);
      const last = page.getByText('Indicador 3').first();
      await last.scrollIntoViewIfNeeded();
      await expect(last).toBeInViewport();
    });
  });
}

for (const size of [{ width: 390, height: 844 }, { width: 820, height: 1180 }, { width: 1180, height: 820 }]) {
  test.describe(`dashboard ${size.width}×${size.height}`, () => {
    test.use({ viewport: size, hasTouch: true });

    test('las tarjetas siguen visibles', async ({ page, baseURL }) => {
      await open(page, baseURL!);
      expect(await visibleCard(page)).toBeGreaterThanOrEqual(150);
    });
  });
}
