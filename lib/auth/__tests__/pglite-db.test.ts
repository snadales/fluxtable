import { describe, expect, it } from 'vitest';
import { workspaces } from '@/db/schema';
import { createTestDb } from './pglite-db';

describe('base de pruebas PGlite', () => {
  it.each([false, true])('inicializa una base aislada (migraciones: %s)', async (migrations) => {
    const first = await createTestDb({ migrations });
    try {
      const second = await createTestDb({ migrations });
      try {
        const [workspace] = await first.db.insert(workspaces)
          .values({ name: 'Pruebas', slug: 'fixture' }).returning();
        expect(workspace.id).toBeTruthy();
        expect(await first.db.select().from(workspaces)).toHaveLength(1);
        expect(await second.db.select().from(workspaces)).toEqual([]);
      } finally {
        await second.client.close();
      }
    } finally {
      await first.client.close();
    }
  }, 20_000);
});
