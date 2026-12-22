import { test, expect } from '@playwright/test';

test('la vista pública inválida responde 404 sin login, rastreo ni caché', async ({ request }) => {
  for (const path of ['/p/invalido', '/api/public/views/invalido', '/api/public/attachments/invalido']) {
    const response = await request.get(path);
    expect(response.status()).toBe(404);
    expect(response.headers()['referrer-policy']).toBe('no-referrer');
    expect(response.headers()['x-robots-tag']).toBe('noindex, nofollow');
    expect(response.headers()['cache-control']).toContain('no-store');
    expect((await request.post(path)).status()).toBe(401);
  }
});
