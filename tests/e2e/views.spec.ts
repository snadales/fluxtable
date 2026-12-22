import { expect, test } from '@playwright/test';

for (const role of ['editor', 'viewer']) {
  test('borrador, enlace y guardado explícito de ' + role, async ({ page, baseURL }) => {
    const writes: string[] = [];
    const table = { id: 'tabla', legacyId: 865, name: 'Pedidos' };
    const updatedAt = '2026-11-20T10:00:00.000Z';
    const original = { id: 'ventas', name: 'Ventas', isDefault: true, scope: 'shared', updatedAt,
      config: { filters: [], sorts: [], hiddenFieldIds: [] } };
    let views = [original];
    await page.route('**/*', async route => {
      const request = route.request();
      const { pathname, origin } = new URL(request.url());
      if (origin !== baseURL) return route.abort();
      if (request.isNavigationRequest()) return route.continue({ url: baseURL + '/' });
      if (!pathname.startsWith('/api/')) return route.continue();
      if (pathname === '/api/database/views/ventas/public') {
        const fields = [{ id: 'cliente', name: 'Cliente' }, { id: 'importe', name: 'Importe' }];
        if (request.method() === 'GET') return route.fulfill({ json: { fields, links: [], updatedAt, attachmentsReady: true } });
        if (request.method() === 'DELETE') return route.fulfill({ status: 204 });
        const settings = request.postDataJSON();
        expect(settings).toEqual({ fieldIds: ['cliente'], allowAttachments: true, allowExport: false,
          showSearch: true, expiresInDays: 7, updatedAt });
        return route.fulfill({ status: 201, json: { url: '/p/simulado', link: { id: 'uno', createdAt: updatedAt,
          settings, hits: 0, csvDownloads: 0, attachmentDownloads: 0 } } });
      }
      if (pathname.startsWith('/api/database/views/') && request.method() !== 'GET') {
        writes.push(request.method());
        const body = request.postDataJSON();
        if (request.method() === 'PATCH') {
          expect(request.headers()['if-match']).toBe('"' + updatedAt + '"');
          if (pathname.endsWith('/copia')) {
            expect(body.config.search).toBe('María');
            views[1] = { ...views[1], ...body, updatedAt: '2026-11-22T10:00:00.000Z' };
            return route.fulfill({ json: views[1] });
          }
          views = [{ ...original, updatedAt: '2026-11-21T10:00:00.000Z' }];
          return route.fulfill({ status: 409, json: {} });
        }
        expect(body.scope).toBe(role === 'editor' ? 'shared' : 'personal');
        expect(body.config).toMatchObject({
          v: 1, filters: { conditions: [{ fieldId: 'cliente', value: 'Mar' }] },
          sorts: [{ fieldId: 'cliente' }], hiddenFieldIds: ['importe'], fieldOrder: ['importe', 'cliente'],
        });
        const saved = { ...body, id: 'copia', updatedAt };
        views.push(saved);
        return route.fulfill({ json: saved, status: 201 });
      }
      const data: Record<string, unknown> = {
        '/api/v1/auth/me': { role: 'member', name: 'Prueba', email: 'usuario@example.test' },
        '/api/database/tables': [table], '/api/database/tables/865': table,
        '/api/database/views/table/865': views,
        '/api/database/fields/table/865': [{ id: 'cliente', name: 'Cliente', type: 'text', isPrimary: true },
          { id: 'importe', name: 'Importe', type: 'number' }],
        '/api/database/rows/table/865': { results: [{ id: 'a', Cliente: 'María', Importe: 5 }, { id: 'b', Cliente: 'Luis', Importe: 4 }] },
      };
      return route.fulfill({ json: data[pathname] ?? [], headers: { 'X-Workspace-Role': role, 'X-Can-Publish': String(role === 'editor'), 'X-View-User': role } });
    });
    await page.goto('/t/865');
    await expect(page).toHaveURL(/\/v\/ventas$/);
    await expect(page.getByText('Vista modificada')).toHaveCount(0);
    await page.getByRole('button', { name: 'Ventas', exact: true }).click();
    const links = page.getByRole('button', { name: 'Enlaces públicos' });
    if (role === 'viewer') {
      await expect(links).toHaveCount(0);
    } else {
      await links.click();
      const dialog = page.getByRole('dialog');
      await dialog.getByText('Columnas visibles', { exact: false }).click();
      await dialog.getByLabel('Importe').uncheck();
      await dialog.getByLabel('Permitir exportar CSV').uncheck();
      await dialog.getByLabel('Caducidad').selectOption('7');
      await dialog.getByText('Crear enlace público').click();
      await expect(dialog.getByLabel('Enlace público', { exact: true })).toHaveValue(baseURL + '/p/simulado');
      page.once('dialog', prompt => prompt.accept());
      await dialog.getByText('Revocar', { exact: true }).click();
      await expect(dialog.getByText('Enlace revocado.')).toBeVisible();
      await dialog.getByText('Cerrar', { exact: true }).click();
    }
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Filtro', exact: true }).click();
    await page.getByText('Añadir condición').click();
    await page.getByPlaceholder('Valor...').fill('Mar');
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Ordenar', exact: true }).click();
    await page.getByText('Añadir ordenamiento').click();
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Campos', exact: true }).click();
    await page.getByLabel('Mover Importe a la izquierda').click();
    await page.getByRole('button', { name: 'Ocultar todos' }).click();
    await page.keyboard.press('Escape');
    await expect(page.getByText('Vista modificada')).toBeVisible();
    await page.goto('/t/865/v/ventas?q=Luis');
    await expect(page.getByLabel('Buscar registros')).toHaveValue('Luis');
    await expect(page.getByText('Cliente Mar ×')).toBeVisible();
    await page.getByLabel('Buscar registros').fill('');
    expect(writes).toEqual([]);
    const save = page.getByRole('button', { name: 'Guardar', exact: true });
    if (role === 'viewer') {
      await expect(save).toHaveCount(0);
      await expect(page.getByText('Guardar como nueva')).toHaveCount(0);
    } else {
      await save.click();
      await expect(page.getByText('Otra persona cambió esta vista')).toBeVisible();
      await page.getByText('Ver cambios').click();
      await expect(page.getByText(/Versión guardada/)).toBeVisible();
    }
    page.once('dialog', dialog => dialog.accept('Mi filtro'));
    await page.getByText(role === 'viewer' ? 'Guardar como personal' : 'Guardar como nueva').click();
    await expect(page).toHaveURL(/\/v\/copia$/);
    await page.reload();
    await expect(page.getByText('Mi filtro', { exact: true })).toBeVisible();
    await expect(page.getByText('Vista modificada')).toHaveCount(0);
    await expect(page.getByText('Cliente Mar ×')).toBeVisible();
    await expect(page.getByText('Luis', { exact: true })).toHaveCount(0);
    expect(writes).toEqual(role === 'viewer' ? ['POST'] : ['PATCH', 'POST']);
    await page.getByLabel('Buscar registros').fill('María');
    await save.click();
    await expect(page.getByText('Vista modificada')).toHaveCount(0);
    await expect(page).toHaveURL(/\/v\/copia$/);
    await page.getByLabel('Buscar registros').fill('Cambio local');
    await page.getByRole('button', { name: 'Descartar', exact: true }).click();
    await expect(page.getByLabel('Buscar registros')).toHaveValue('María');
    await expect.poll(() => page.evaluate(() => localStorage.getItem('view:copia:draft'))).toBeNull();
    views = [original];
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(page).toHaveURL(/\/v\/ventas$/);
    await expect(page.getByText(/Vista no disponible/)).toBeVisible();
  });
}
