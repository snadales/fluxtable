import { expect, it } from 'vitest';
import { views } from '@/db/schema';
import { createTestDb } from '@/lib/auth/__tests__/pglite-db';

it('0007 conserva las configuraciones y marca la primera vista compartida por tabla', async () => {
  const { client, db } = await createTestDb({
    migrations: true,
    async beforeMigration(pg, index) {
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
