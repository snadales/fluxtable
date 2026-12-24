import { expect, test } from '@playwright/test';
import { mockApp } from './mock-app';

test('el gráfico rotula las opciones con su nombre, no con su identificador', async ({ page, baseURL }) => {
  // ECharts dibuja en canvas: se registra cada texto pintado.
  await page.addInitScript(() => {
    const drawn: string[] = [];
    (window as unknown as { drawn: string[] }).drawn = drawn;
    const fill = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function (...args) { drawn.push(String(args[0])); return fill.apply(this, args); };
  });
  const card = { id: 'tarjeta', code: 'K1', name: 'Por estado', chartType: 'bar', sourceType: 'local_baserow',
    queryConfigJson: { tableOrView: 'bi_views.tbl_tareas_00000000', dimensions: [{ field: 'estado', alias: 'Estado' }],
      metrics: [{ aggregation: 'count', alias: 'Total' }] }, visualConfigJson: {} };
  const dashboard = { id: 'informe', code: 'D1', name: 'Informe', cards: [card], tabs: [] };
  await mockApp(page, baseURL!, {
    '/api/bi/dashboards': { dashboards: [dashboard] },
    '/api/bi/dashboards/informe': { dashboard },
    '/api/bi/query': { columns: ['Estado', 'Total'], data: [{ Estado: 'op-1', Total: 2 }],
      labels: { Estado: { 'op-1': 'Pendiente' } } },
  });
  await page.goto('/d/informe');
  const drawn = () => page.evaluate(() => (window as unknown as { drawn: string[] }).drawn);
  await expect.poll(drawn).toContain('Pendiente');
  expect(await drawn()).not.toContain('op-1');
});
