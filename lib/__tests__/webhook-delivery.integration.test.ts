import { createHmac, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import * as schema from '@/db/schema';
import { drainWebhookQueue, triggerTableWebhooks } from '../webhook-dispatcher';

const postgres = vi.hoisted(() => ({ db: null as PGlite | null }));
vi.mock('@/db', async () => {
  const { PGlite } = await import('@electric-sql/pglite');
  const { drizzle } = await import('drizzle-orm/pglite');
  const schema = await import('@/db/schema');
  postgres.db = new PGlite();
  return { db: drizzle(postgres.db, { schema }), schema };
});

beforeAll(async () => {
  await postgres.db!.exec(`
    CREATE TABLE webhooks (
      id uuid PRIMARY KEY, table_id uuid NOT NULL, name text NOT NULL, url text NOT NULL,
      events jsonb NOT NULL, request_type text NOT NULL DEFAULT 'POST',
      headers jsonb NOT NULL DEFAULT '{}'::jsonb, is_active boolean NOT NULL DEFAULT true,
      created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
    );
  `);
  await postgres.db!.exec(readFileSync('db/migrations/0005_webhook_delivery_queue.sql', 'utf8'));
});

afterAll(async () => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  await postgres.db?.close();
});

describe('cola de entrega de webhooks', () => {
  it('conserva bytes, actor y evento al reintentar, y deja una entrega agotada en dead-letter', async () => {
    const client = postgres.db!;
    const db = drizzle(client, { schema });
    const tableId = randomUUID();
    const secret = 'firma-local-sintetica';
    const ref = 'FLUXTABLE_WEBHOOK_SECRET_TEST';
    vi.stubEnv('FLUXTABLE_WEBHOOK_HOSTS', 'webhook.invalid');
    vi.stubEnv(ref, secret);
    const fetchMock = vi.fn(async () => new Response(null, { status: 503 }));
    vi.stubGlobal('fetch', fetchMock);
    await db.insert(schema.webhooks).values({
      id: randomUUID(), tableId, name: 'fixture', url: 'https://webhook.invalid/fixture',
      events: ['rows.updated'], watchFields: ['decision'], secretEnv: ref,
    });
    const actor = { type: 'user' as const, id: 'actor-fixture' };
    const old = [{ id: 'r1', decision: 'Pendiente' }];
    const items = [{ id: 'r1', decision: 'Aprobar' }];
    await triggerTableWebhooks(tableId, 'rows.updated', items, { actor, old, changed_fields: ['resumen'] });
    await drainWebhookQueue();
    expect(fetchMock).not.toHaveBeenCalled();
    await triggerTableWebhooks(tableId, 'rows.updated', items, { actor, old, changed_fields: ['decision'] });

    // Adelanta únicamente la fecha de disponibilidad de la entrada de prueba.
    for (const expectedDelay of [5, 15, 45]) {
      await drainWebhookQueue();
      const result = await client.query<{ seconds: number }>(
        'SELECT ceil(extract(epoch from (available_at - now())))::int AS seconds FROM webhook_deliveries',
      );
      expect(result.rows[0].seconds).toBe(expectedDelay);
      await client.exec('UPDATE webhook_deliveries SET available_at = now()');
    }
    await drainWebhookQueue();
    await drainWebhookQueue();
    expect(fetchMock).toHaveBeenCalledTimes(4);
    const captured = fetchMock.mock.calls as unknown as [string, RequestInit][];
    const body = captured[0][1].body as string;
    for (const [, request] of captured) {
      expect(request.body).toEqual(body);
      expect(new Headers(request.headers).get('x-fluxtable-signature'))
        .toBe('sha256=' + createHmac('sha256', secret).update(body).digest('hex'));
    }
    expect(JSON.parse(body)).toMatchObject({ event_type: 'rows.updated', actor, old, items, changed_fields: ['decision'] });
    const dead = await client.query('SELECT failures, last_error FROM webhook_deliveries WHERE dead_at IS NOT NULL');
    expect(dead.rows).toEqual([{ failures: 4, last_error: 'HTTP_503' }]);
  });
});

it('vuelve a comprobar el destino de un webhook ya guardado al enviarlo', async () => {
  const database = drizzle(postgres.db!, { schema });
  const tableId = randomUUID();
  vi.stubEnv('FLUXTABLE_WEBHOOK_HOSTS', '');
  const send = vi.fn();
  vi.stubGlobal('fetch', send);
  await database.insert(schema.webhooks).values({
    id: randomUUID(), tableId, name: 'Retirado', url: 'https://retirado.invalid/', events: ['rows.created'],
  });
  await triggerTableWebhooks(tableId, 'rows.created', [{ id: 'fila' }]);
  await drainWebhookQueue();
  expect(send).not.toHaveBeenCalled();
});
