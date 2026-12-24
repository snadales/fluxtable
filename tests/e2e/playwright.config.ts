import { fileURLToPath } from 'node:url';
import { defineConfig, devices } from '@playwright/test';

const baseURL = 'http://127.0.0.1:39166';
const enCI = Boolean(process.env.GITHUB_ACTIONS);

export default defineConfig({
  testDir: '.',
  testMatch: '*.spec.ts',
  outputDir: '../../test-results',
  forbidOnly: Boolean(process.env.CI),
  workers: 1,
  reporter: enCI
    ? [['list'], ['html', { outputFolder: '../../playwright-report', open: 'never' }], ['json', { outputFile: '../../test-results-ci/e2e.json' }]]
    : 'list',
  use: {
    baseURL,
    trace: 'retain-on-failure',
    screenshot: enCI ? 'on' : 'off',
  },
  // WebKit necesita bibliotecas del sistema: se activa en la CI con E2E_WEBKIT=1.
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    ...(process.env.E2E_WEBKIT ? [{ name: 'webkit', use: { ...devices['Desktop Safari'] } }] : []),
  ],
  webServer: {
    command: 'npm run dev -- --hostname 127.0.0.1 --port 39166',
    cwd: fileURLToPath(new URL('../..', import.meta.url)),
    url: `${baseURL}/login`,
    reuseExistingServer: false,
    timeout: 120_000,
    env: {
      // La prueba de humo no requiere BD; bloquear la conexión a cualquier instancia real.
      DATABASE_URL: 'postgresql:///fluxtable_e2e?host=/tmp/fluxtable-e2e-no-db',
      NEXT_TELEMETRY_DISABLED: '1',
    },
  },
});
