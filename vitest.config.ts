import { configDefaults, defineConfig } from 'vitest/config';
import path from 'path';

export default defineConfig({
  test: {
    globals: true,
    // Las pruebas corren en hora de Chile salvo que se pida otra zona (TZ=UTC npm test).
    env: { TZ: process.env.TZ ?? 'America/Santiago' },
    exclude: [...configDefaults.exclude, 'packages/n8n-nodes-fluxtable/tests/**', 'tests/e2e/**'],
    environment: 'node',
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json', 'html'],
      include: ['lib/**/*.ts'],
      exclude: ['lib/**/__tests__/**', 'lib/**/*.test.ts'],
      // Piso: la cobertura medida al activar la CI (snadales/fluxtable#111). Meta mínima en permisos y políticas: 80 %.
      thresholds: {
        statements: 84,
        branches: 81,
        functions: 92,
        lines: 84,
        'lib/auth/**': { statements: 80, branches: 80, functions: 80, lines: 80 },
        'lib/record-policy.ts': { statements: 80, branches: 80, functions: 80, lines: 80 },
      },
    },
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './'),
    },
  },
});
