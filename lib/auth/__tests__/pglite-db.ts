/**
 * BD Postgres en memoria (PGlite) con el esquema actual de Drizzle, para pruebas de integración
 * de rutas (#54). No toca ninguna BD real.
 */
import { createRequire } from 'module';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { readMigrationFiles } from 'drizzle-orm/migrator';
import { fileURLToPath } from 'node:url';
import * as schema from '@/db/schema';
import '@/db/query-errors'; // mismos errores que la aplicación

export async function createTestDb({ migrations = false, beforeMigration }: {
  migrations?: boolean;
  beforeMigration?: (client: PGlite, index: number) => Promise<void>;
} = {}) {
  const client = new PGlite();
  const db = drizzle(client, { schema });
  try {
    if (migrations) {
      const files = readMigrationFiles({
        migrationsFolder: fileURLToPath(new URL('../../../db/migrations', import.meta.url)),
      });
      // Algunas migraciones históricas contienen varias sentencias por bloque.
      for (const [index, file] of files.entries()) {
        await beforeMigration?.(client, index);
        for (const statement of file.sql) await client.exec(statement);
      }
    } else {
      // La versión ESM de drizzle-kit/api no carga en vitest; se usa la CJS.
      const { generateDrizzleJson, generateMigration } = createRequire(import.meta.url)('drizzle-kit/api');
      const statements = await generateMigration(generateDrizzleJson({}), generateDrizzleJson(schema));
      for (const stmt of statements) await client.exec(stmt);
    }
    return { client, db };
  } catch (error) {
    await client.close();
    throw error;
  }
}
