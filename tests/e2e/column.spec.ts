import { expect, test } from '@playwright/test';

for (const role of ['editor', 'viewer']) {
  test(`la grilla respeta el rol ${role} y el identificador del campo`, async ({ page, baseURL }) => {
    const table = { id: 'tabla', name: 'Ventas', legacyId: 865 };
    const base = { id: 'base', name: 'Módulo de prueba', tables: [table] };
    const workspace = { id: 'ws', name: 'Prueba', role, bases: [base], membersCount: 1 };
    const field = { id: 'campo-importe', name: 'Importe', type: 'number' };
    let converted = false;
    const writes: string[] = [];
    await page.route('**/*', async route => {
      const request = route.request();
      const { pathname, origin } = new URL(request.url());
      if (origin !== baseURL) return route.abort();
      if (!pathname.startsWith('/api/')) return route.continue();
      if (request.method() === 'POST') writes.push(pathname);
      switch (pathname) {
        case '/api/v1/auth/me':
          return route.fulfill({ json: { role: 'member', name: 'Prueba', email: 'usuario@example.test' } });
        case '/api/database/workspaces':
          return route.fulfill({ json: [workspace] });
        case '/api/database/tables':
          return route.fulfill({ json: [table] });
        case '/api/database/tables/865':
          return route.fulfill({ json: { ...table, base } });
        case '/api/database/fields/table/865':
          return route.fulfill({ headers: { 'X-Workspace-Role': role }, json: [
            { ...field, options: converted ? { format: 'percent' } : {} },
          ] });
        case '/api/database/rows/table/865':
          return route.fulfill({ json: { results: [{ id: 'fila', Importe: 45 }] } });
        case '/api/database/fields/campo-importe/convert': {
          const input = request.postDataJSON();
          expect(input).toMatchObject({ targetType: 'number', options: { format: 'percent' } });
          if (input.dryRun) return route.fulfill({ json: {
            revision: 'inicial', affected: 1, failed: 0, samples: [{ id: 'fila', before: 45, after: 45 }],
          } });
          expect(input.revision).toBe('inicial');
          converted = true;
          return route.fulfill({ json: { snapshotId: 'copia' } });
        }
        case '/api/database/snapshots/copia/restore':
          converted = false;
          return route.fulfill({ json: { success: true } });
        default:
          return route.fulfill({ json: [] });
      }
    });
    await page.goto('/');
    await page.getByText(base.name, { exact: true }).last().click();
    await page.getByRole('button', { name: 'Más', exact: true }).click();
    await expect(page.getByText('Webhooks', { exact: true })).toHaveCount(0);
    await expect(page.getByText('CSV', { exact: true })).toBeVisible();
    if (role === 'viewer') await expect(page.getByText('Columna', { exact: true })).toHaveCount(0);
    await page.keyboard.press('Escape');
    await page.getByTitle('Acciones de columna').click();
    await expect(page.getByText('Eliminar campo')).toHaveCount(0);
    const edit = page.getByText('Editar campo', { exact: true });
    if (role === 'viewer') {
      await expect(edit).toHaveCount(0);
      await expect(page.getByText('Columna', { exact: true })).toHaveCount(0);
      return;
    }
    await edit.click();
    const dialog = page.getByRole('dialog', { name: 'Editar campo' });
    await dialog.getByText('Porcentaje', { exact: true }).click();
    await dialog.getByRole('button', { name: 'Vista previa' }).click();
    await expect(dialog.getByText('45 → 45 %')).toBeVisible();
    await dialog.getByRole('button', { name: 'Guardar conversión' }).click();
    await expect(page.getByText('45 %', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Deshacer conversión', exact: true }).click();
    await expect(page.getByText('45 %', { exact: true })).toHaveCount(0);
    expect(writes).toEqual(['/api/database/fields/campo-importe/convert', '/api/database/fields/campo-importe/convert',
      '/api/database/snapshots/copia/restore']);
  });
}
