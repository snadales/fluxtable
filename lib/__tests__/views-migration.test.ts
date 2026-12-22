import { expect, it } from 'vitest';
import { views, publicLinks } from '@/db/schema';
import { createTestDb } from '@/lib/auth/__tests__/pglite-db';

it('0007 y 0008 conservan las configuraciones y marcan la primera vista compartida por tabla', async () => {
  const { client, db } = await createTestDb({
    migrations: true,
    async beforeMigration(pg, index) {
      if (index === 8) await pg.exec('UPDATE views SET public_token = gen_random_uuid()::text, is_public = true');
      if (index !== 7) return;
      await pg.exec(`
        INSERT INTO workspaces (name, slug) VALUES ('Prueba', 'prueba');
        INSERT INTO bases (name, workspace_id) SELECT 'Base', id FROM workspaces;
        INSERT INTO tables (name, base_id) SELECT nombre, id FROM bases CROSS JOIN (VALUES ('A'), ('B')) t(nombre);
        INSERT INTO views (name, table_id, "order", config)
          SELECT nombre, id, posicion, '{"filters":[],"sorts":[],"hiddenFieldIds":["coste"]}'
          FROM tables CROSS JOIN (VALUES ('Otra', 2), ('Inicial', 1)) v(nombre, posicion);
      `);
    },
  });
  try {
    const saved = await db.select().from(views);
    expect(saved).toHaveLength(4);
    await expect(client.exec('SELECT public_token FROM views')).rejects.toThrow(/public_token/);
    expect(await db.select().from(publicLinks)).toEqual([]);
    const link = { kind: 'view' as const, resourceId: saved[0].id, settings: {}, tokenHash: 'ab'.repeat(32) };
    await expect(db.insert(publicLinks).values({ ...link, tokenHash: 'ab' })).rejects.toThrow(/public_links_hash_size/);
    await db.insert(publicLinks).values(link);
    expect((await db.select().from(publicLinks))[0]).toMatchObject({ ...link, hits: 0, revokedAt: null });
    await expect(db.insert(publicLinks).values(link)).rejects.toThrow(/unique/);
    for (const view of saved) {
      expect(view).toMatchObject({ scope: 'shared', ownerId: null, createdBy: null,
        isDefault: view.name === 'Inicial', config: { hiddenFieldIds: ['coste'] } });
    }
    await expect(client.exec('UPDATE views SET is_default = true')).rejects.toThrow(/views_default_per_table/);
    await expect(client.exec("UPDATE views SET scope = 'personal'")).rejects.toThrow(/views_scope_owner/);
  } finally {
    await client.close();
  }
}, 30000);
