import { fileURLToPath } from 'node:url';
import { defineConfig, devices } from '@playwright/test';

const baseURL = 'http://127.0.0.1:39166';

export default defineConfig({
  testDir: '.',
  testMatch: '*.spec.ts',
  outputDir: '../../test-results',
  forbidOnly: Boolean(process.env.CI),
  workers: 1,
  reporter: 'list',
  use: {
    baseURL,
    trace: 'retain-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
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
