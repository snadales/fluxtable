import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: { include: ['packages/n8n-nodes-fluxtable/tests/**/*.test.ts'] },
});
