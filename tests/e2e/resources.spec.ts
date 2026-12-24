import { expect, test } from '@playwright/test';

for (const [device, width, height] of [['iphone', 390, 844], ['ipad', 820, 1180], ['web', 1280, 800]] as const) {
  test(`las fuentes son propias y la política en modo informe no las objeta (${device})`, async ({ page, baseURL }, info) => {
    const external: string[] = [];
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin === baseURL) return route.continue();
      external.push(url.origin);
      return route.abort();
    });
    await page.addInitScript(() => {
      const found: string[] = [];
      Object.assign(window, { cspViolations: found });
      // `eval` solo lo usa el servidor de desarrollo de Next.js.
      document.addEventListener('securitypolicyviolation', e => {
        if (e.disposition === 'report' && e.blockedURI !== 'eval') found.push(`${e.effectiveDirective} ${e.blockedURI}`);
      });
    });
    await page.setViewportSize({ width, height });
    const response = await page.goto('/login');
    expect(response!.headers()['content-security-policy-report-only']).toContain("font-src 'self'");
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    const fonts = await page.evaluate(async () => {
      await document.fonts.ready;
      const loaded = await Promise.all(['400 16px Manrope', "400 16px 'JetBrains Mono'"].map(f => document.fonts.load(f)));
      return loaded.map(faces => faces.length > 0);
    });
    expect(fonts).toEqual([true, true]);
    expect(external).toEqual([]);
    expect(await page.evaluate(() => (window as unknown as { cspViolations: string[] }).cspViolations)).toEqual([]);
    await page.screenshot({ path: info.outputPath(`recursos-${device}.png`) });
  });
}
