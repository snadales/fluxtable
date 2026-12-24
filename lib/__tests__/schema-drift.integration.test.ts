/**
 * Prueba de deriva (#83): las migraciones deben producir el mismo esquema que db/schema.ts.
 * BD en memoria (PGlite); no toca ninguna BD real.
 */
import { createRequire } from 'node:module';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { PGlite } from '@electric-sql/pglite';
import { readMigrationFiles } from 'drizzle-orm/migrator';
import { describe, expect, it } from 'vitest';
import * as schema from '@/db/schema';
import { createTestDb } from '@/lib/auth/__tests__/pglite-db';

const migrationsFolder = fileURLToPath(new URL('../../db/migrations', import.meta.url));

// Objetos que las migraciones crean a propósito y db/schema.ts no declara.
const ONLY_IN_MIGRATIONS = ['webhook_deliveries', 'webhooks_secret_env_unique', 'ft_row_unique_'];

async function catalog(client: PGlite) {
  const columns = await client.query<{ k: string; v: string }>(`
    select table_name || '.' || column_name as k,
      data_type || coalesce('(' || character_maximum_length || ')', '') || ' ' || is_nullable
        || ' ' || coalesce(column_default, '') as v
    from information_schema.columns where table_schema = 'public'`);
  // Índices y unicidades por definición (tabla, método, columnas), sin importar el nombre.
  const indexes = await client.query<{ k: string; v: string }>(`
    select tablename || ' ' || regexp_replace(indexdef, '^CREATE (UNIQUE )?INDEX \\S+ ON \\S+', '\\1') as k,
      indexname as v
    from pg_indexes where schemaname = 'public'`);
  const keys = await client.query<{ k: string }>(`
    select conrelid::regclass::text || ' ' || pg_get_constraintdef(oid) as k
    from pg_constraint where connamespace = 'public'::regnamespace and contype in ('p', 'f')`);
  const allowed = (name: string) => ONLY_IN_MIGRATIONS.some((prefix) => name.startsWith(prefix));
  return {
    columns: columns.rows.filter((r) => !allowed(r.k)).map((r) => `${r.k} ${r.v}`).sort(),
    indexes: indexes.rows.filter((r) => !allowed(r.k) && !allowed(r.v)).map((r) => r.k).sort(),
    keys: keys.rows.filter((r) => !allowed(r.k)).map((r) => r.k)
      // Clave foránea creada por la 0002 que schema.ts no declara.
      .filter((k) => !k.startsWith('bi_folders FOREIGN KEY (parent_id)')).sort(),
  };
}

describe('deriva entre migraciones y db/schema.ts', () => {
  it('las migraciones producen el esquema declarado', async () => {
    const migrated = await createTestDb({ migrations: true });
    const declared = await createTestDb();
    try {
      expect(await catalog(migrated.client)).toEqual(await catalog(declared.client));
    } finally {
      await migrated.client.close();
      await declared.client.close();
    }
  }, 30_000);

  it('db:generate no propone cambios sobre el último snapshot', async () => {
    const meta = `${migrationsFolder}/meta`;
    const latest = readdirSync(meta).filter((f) => f.endsWith('_snapshot.json')).sort().at(-1)!;
    const { generateDrizzleJson, generateMigration } = createRequire(import.meta.url)('drizzle-kit/api');
    const snapshot = JSON.parse(readFileSync(`${meta}/${latest}`, 'utf8'));
    expect(await generateMigration(snapshot, generateDrizzleJson(schema))).toEqual([]);
  });

  it('la 0009 es repetible y conserva los datos', async () => {
    const { client } = await createTestDb({ migrations: true });
    try {
      await client.exec(`
        insert into workspaces (id, name, slug) values ('00000000-0000-0000-0000-000000000001', 'w', 'w');
        insert into comments (target_type, target_id, content) values ('table', 't', 'hola');`);
      const before = await catalog(client);
      const migration = readMigrationFiles({ migrationsFolder }).at(-1)!;
      for (const statement of migration.sql) await client.exec(statement);
      expect(await catalog(client)).toEqual(before);
      const rows = await client.query('select content from comments');
      expect(rows.rows).toEqual([{ content: 'hola' }]);
    } finally {
      await client.close();
    }
  }, 30_000);
});
