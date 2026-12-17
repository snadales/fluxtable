import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { uniqueFieldConflict } from '../unique-field-conflict';

const table = '30000000-1111-4000-8aaa-123456789001';
const otherTable = '30000000-1111-4000-8aaa-123456789002';
const key = '30000000-1111-4000-8aaa-123456789003';
const migration = readFileSync(new URL('../../db/migrations/0006_unique_fields.sql', import.meta.url), 'utf8');
let db: PGlite;

async function addField(unique: boolean) {
  await db.query('INSERT INTO fields (id, table_id, options) VALUES ($1, $2, $3)', [
    key, table, { unique },
  ]);
}

async function addRow(value: string | null, tableId = table) {
  return db.query<{ id: number }>(
    'INSERT INTO records (table_id, data) VALUES ($1, $2) RETURNING id', [tableId, { [key]: value }]
  ).then(({ rows }) => rows[0].id);
}

async function expectConflict(operation: Promise<unknown>) {
  let error: unknown;
  try { await operation; } catch (caught) { error = caught; }
  expect(uniqueFieldConflict(error)).toBe(key);
}

describe('FT-6: unicidad de campos por tabla', () => {
  beforeEach(async () => {
    db = new PGlite();
    await db.exec(`
      CREATE TABLE fields (id uuid PRIMARY KEY, table_id uuid NOT NULL, options jsonb NOT NULL, deleted_at timestamptz);
      CREATE TABLE records (id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY, table_id uuid NOT NULL,
        data jsonb NOT NULL, deleted_at timestamptz);
    `);
    await db.exec(migration);
  });

  afterEach(async () => { await db.close(); });

  it('mantiene el alcance por tabla y deja pasar valores nulos', async () => {
    await addField(true);
    await addRow('conv:1');
    await expectConflict(addRow('conv:1'));
    await addRow('conv:1', otherTable);
    await addRow(null);
    await addRow(null);
  });

  it('conserva una sola escritura cuando dos altas compiten por la misma clave', async () => {
    await addField(true);
    const results = await Promise.allSettled([addRow('conv:2'), addRow('conv:2')]);
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    const rejected = results.find(result => result.status === 'rejected');
    expect(rejected?.status === 'rejected' && uniqueFieldConflict(rejected.reason)).toBe(key);
  });

  it('impide duplicar con PATCH y al restaurar, admite reutilizar una clave borrada', async () => {
    await addField(true);
    const first = await addRow('conv:1');
    const second = await addRow('conv:2');
    await expectConflict(db.query('UPDATE records SET data = $1 WHERE id = $2', [{ [key]: 'conv:1' }, second]));
    await db.query('UPDATE records SET deleted_at = now() WHERE id = $1', [first]);
    await addRow('conv:1');
    await expectConflict(db.query('UPDATE records SET deleted_at = NULL WHERE id = $1', [first]));
  });

  it('revierte un lote completo si alguna fila contiene una clave duplicada', async () => {
    await addField(true);
    await addRow('conv:1');
    await expectConflict(db.transaction(async (tx) => {
      await tx.query('INSERT INTO records (table_id, data) VALUES ($1, $2)', [table, { [key]: 'conv:3' }]);
      await tx.query('INSERT INTO records (table_id, data) VALUES ($1, $2)', [table, { [key]: 'conv:1' }]);
    }));
    expect((await db.query('SELECT * FROM records')).rows).toHaveLength(1);
  });

  it('rechaza activar unicidad sobre duplicados existentes y conserva los datos', async () => {
    await addField(false);
    await addRow('conv:1');
    await addRow('conv:1');
    await expectConflict(db.query('UPDATE fields SET options = $1', [{ unique: true }]));
    expect((await db.query('SELECT * FROM records')).rows).toHaveLength(2);
    expect((await db.query('SELECT options FROM fields')).rows).toEqual([{ options: { unique: false } }]);
  });

  it('es idempotente y permite quitar la unicidad explícitamente', async () => {
    await addField(true);
    await addRow('conv:1');
    await db.exec(migration);
    await expectConflict(addRow('conv:1'));
    await db.query('UPDATE fields SET options = $1', [{ unique: false }]);
    await addRow('conv:1');
  });
});
