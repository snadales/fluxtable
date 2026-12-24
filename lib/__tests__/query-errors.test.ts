import { afterAll, expect, it } from 'vitest';
import '@/db/query-errors';
import * as s from '@/db/schema';
import { createTestDb } from '@/lib/auth/__tests__/pglite-db';

const created = createTestDb();
afterAll(async () => { await (await created).client.close(); });

it('un fallo de consulta no expone el SQL ni sus parámetros, también en transacciones', async () => {
  const { db } = await created;
  const row = { email: 'dato-privado@example.test' };
  await db.insert(s.users).values(row);
  for (const attempt of [
    () => db.insert(s.users).values(row),
    () => db.transaction(async tx => { await tx.insert(s.users).values(row); }),
  ]) {
    const error = await attempt().then(() => null, (e: Error & { code?: string }) => e);
    expect(error?.code).toBe('23505');
    expect(error?.message).not.toContain('dato-privado');
    expect(error?.message).not.toContain('insert into');
  }
});
