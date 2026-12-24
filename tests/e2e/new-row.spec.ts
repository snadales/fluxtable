import { expect, test } from '@playwright/test';
import { openTable } from './mock-table';

test('la fila nueva va vacía y recibe el foco', async ({ page, baseURL }) => {
  const sent: unknown[] = [];
  await openTable(page, baseURL!, sent);
  await page.getByRole('button', { name: 'Nueva fila' }).last().click();
  await expect(page.locator('[data-cell="0:0"]')).toBeFocused();
  expect(sent).toEqual([{}]);
});
