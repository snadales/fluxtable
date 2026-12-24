const { resolve } = require('node:path');
const { Client } = require('pg');
const { drizzle } = require('drizzle-orm/node-postgres');
const { migrate } = require('drizzle-orm/node-postgres/migrator');

async function migrateDatabase() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error('Falta DATABASE_URL');
  }

  const client = new Client({ connectionString, connectionTimeoutMillis: 10_000 });
  try {
    await client.connect();
    await client.query("SET lock_timeout = '30s'");
    // Drizzle lee el journal antes de su transacción. Serializar esa lectura
    // con las escrituras permite que varios arranques compartan la misma base.
    await client.query('SELECT pg_advisory_lock(hashtext($1))', ['fluxtable:migrations']);
    await migrate(drizzle(client), {
      migrationsFolder: resolve(__dirname, '../db/migrations'),
    });
  } finally {
    await client.end();
  }
}

migrateDatabase().catch((error) => {
  // Los detalles de PostgreSQL pueden incluir valores de las filas.
  const sqlState = error.cause?.code ?? error.code;
  const code = /^[0-9A-Z]{5}$/.test(sqlState ?? '') ? ` (SQLSTATE ${sqlState})` : '';
  console.error(`[FluxTable] Falló la migración${code}. Se detuvo el arranque.`);
  process.exitCode = 1;
});
