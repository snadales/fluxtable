import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { mockApp, WIDTHS } from './mock-app';

const card = { id: 'k', code: 'K001', name: 'Ventas del mes', type: 'KPI', config: {} };
const dashboard = { id: 'informe', name: 'Ventas', code: 'D1', access: { canEdit: true }, cards: [card], tabs: [] };

const replies = {
  '/api/bi/dashboards': { dashboards: [dashboard] },
  '/api/bi/dashboards/informe': { dashboard },
};

interface Case {
  title: string;
  path: string;
  /** Anchos en que existe el control que lo abre. */
  widths?: number[];
  /** Devuelve el control que abre el diálogo, ya a la vista. */
  trigger: (page: Page) => Promise<Locator>;
  /** Control que recupera el foco, si el que abre desaparece con su menú. */
  returnsTo?: (page: Page) => Locator;
}

async function sidebar(page: Page) {
  const nav = page.getByRole('navigation', { name: 'Navegación móvil' });
  await expect(page.locator('.app-shell')).toBeVisible();
  if (await nav.isVisible()) await nav.getByRole('button', { name: 'Más' }).click();
  return page.locator('aside:visible');
}

const fromSidebar = (title: string, name: string | RegExp): Case => ({
  title,
  path: '/t/865',
  trigger: async (page) => (await sidebar(page)).getByRole('button', { name }),
});

const moduleDots = (page: Page) =>
  page.locator('aside:visible button:has(svg.lucide-ellipsis), aside:visible button:has(svg.lucide-more-horizontal)').first();

const fromModuleMenu = (title: string, name: string): Case => ({
  title,
  path: '/t/865',
  trigger: async (page) => {
    await sidebar(page);
    await moduleDots(page).click();
    return page.locator('aside:visible').getByRole('button', { name, exact: true }).first();
  },
  returnsTo: moduleDots,
});

const moreButton = (page: Page) => page.locator('.table-toolbar button[aria-haspopup="dialog"]').filter({ hasText: 'Más' });

const fromMore = (title: string, name: string, widths?: number[]): Case => ({
  title,
  path: '/t/865',
  widths,
  trigger: async (page) => {
    await moreButton(page).click();
    return page.getByRole('dialog', { name: 'Más acciones' }).getByRole('button', { name });
  },
  returnsTo: moreButton,
});

const cases: Case[] = [
  {
    title: 'Nueva Tarjeta / Reporte',
    path: '/d/informe',
    trigger: async (page) => page.getByRole('button', { name: 'Añadir Tarjeta' }),
  },
  {
    title: 'Facturación del Mes',
    path: '/d/informe',
    trigger: async (page) => page.getByRole('button', { name: 'K001' }),
  },
  fromSidebar('Papelera de Registros', 'Papelera'),
  fromSidebar('Registro de Auditoría Forense', 'Registro de auditoría'),
  fromSidebar('Gestión de Miembros', /^Miembros/),
  fromSidebar('Nueva Carpeta / Módulo de Negocio', 'Crear nueva base de datos'),
  fromModuleMenu('Nueva Carpeta', '+ Nueva Subcarpeta'),
  fromModuleMenu('Tokens de Base de Datos (API)', 'Ver documentos API'),
  fromModuleMenu('Configuración Visual y Metadatos', 'Renombrar'),
  fromMore('Snapshots y Respaldos', 'Copias de seguridad'),
  fromMore('Comentarios · Pedidos', 'Comentarios'),
  fromMore('Webhooks Salientes', 'Webhooks', [820, 1280]),
];

const inside = (dialog: Locator) => dialog.evaluate((el) => el.contains(document.activeElement));

for (const width of WIDTHS) {
  for (const item of cases.filter((c) => !c.widths || c.widths.includes(width))) {
    test(`«${item.title}» a ${width} px: foco atrapado, axe, Escape y retorno`, async ({ page, baseURL }) => {
      await page.setViewportSize({ width, height: 844 });
      await mockApp(page, baseURL!, replies);
      await page.goto(item.path);
      const trigger = await item.trigger(page);
      await trigger.click();
      const dialog = page.getByRole('dialog', { name: item.title });
      await expect(dialog).toBeVisible();
      await expect.poll(() => inside(dialog)).toBe(true);

      for (let i = 0; i < 30; i++) {
        await page.keyboard.press(i % 3 === 2 ? 'Shift+Tab' : 'Tab');
        expect(await inside(dialog), `pulsación ${i + 1}`).toBe(true);
      }
      const { violations } = await new AxeBuilder({ page }).include('dialog[open]').analyze();
      expect(violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')
        .map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([]);

      await page.keyboard.press('Escape');
      await expect(dialog).toHaveCount(0);
      await expect(item.returnsTo?.(page) ?? trigger).toBeFocused();
    });
  }
}

test('con cambios sin guardar, Escape pide confirmación', async ({ page, baseURL }) => {
  await mockApp(page, baseURL!, replies);
  await page.goto('/d/informe');
  await page.getByRole('button', { name: 'Añadir Tarjeta' }).click();
  const dialog = page.getByRole('dialog', { name: 'Nueva Tarjeta / Reporte' });
  await dialog.getByLabel('Título de la Tarjeta *').fill('Borrador');
  page.once('dialog', (confirmation) => confirmation.dismiss());
  await page.keyboard.press('Escape');
  await expect(dialog).toBeVisible();
  page.once('dialog', (confirmation) => confirmation.accept());
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
});

for (const width of WIDTHS) {
  test(`el detalle del registro se abre y cierra con teclado y devuelve el foco a ${width} px`, async ({ page, baseURL }) => {
    await page.setViewportSize({ width, height: 844 });
    await mockApp(page, baseURL!, {
      '/api/database/rows/table/865': { results: [{ id: 'r1', order: '1', 'Código': 'A-1' }] },
    });
    await page.goto('/t/865');
    // En teléfono la tabla se muestra como tarjetas.
    const opener = page.getByRole('button', { name: width < 768 ? 'A-1' : 'Abrir registro 1' });
    await opener.focus();
    await page.keyboard.press('Enter');

    // En teléfono es un diálogo modal; en escritorio, un panel lateral.
    const panel = page.getByRole(width < 768 ? 'dialog' : 'region', { name: 'Detalle del registro' });
    await expect(panel).toBeVisible();
    await expect(page.getByRole('button', { name: 'Cerrar registro' })).toBeFocused();

    await page.keyboard.press('Escape');
    await expect(panel).toHaveCount(0);
    await expect(opener).toBeFocused();
  });
}
