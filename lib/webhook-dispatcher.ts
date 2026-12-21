import { createHmac, randomUUID } from 'node:crypto';
import { db, schema } from '@/db';
import { and, eq, sql } from 'drizzle-orm';

export type WebhookEventType = 'rows.created' | 'rows.updated' | 'rows.deleted';
type WebhookChange = {
  changed_fields: string[];
  old: unknown[];
  actor: { type: 'user' | 'api_token' | 'system'; id: string };
};

export interface WebhookPayload extends Partial<WebhookChange> {
  event_id: string;
  event_type: WebhookEventType;
  table_id: string | number;
  items: unknown[];
  timestamp: string;
}

type Hook = typeof schema.webhooks.$inferSelect;
type Delivery = { id: string; webhook_id: string; payload: string; failures: number; lease_id: string };
const retrySeconds = [5, 15, 45];

export function allowedWebhookUrl(value: unknown) {
  if (typeof value !== 'string') return false;
  try {
    const url = new URL(value);
    const hosts = process.env.FLUXTABLE_WEBHOOK_HOSTS?.split(',').map(host => host.trim().toLowerCase());
    return url.protocol === 'https:' && !url.username && !url.password && !!hosts?.includes(url.host);
  } catch {
    return false;
  }
}

export function validWebhookSecretEnv(value: unknown) {
  return typeof value === 'string' && /^FLUXTABLE_WEBHOOK_SECRET_[A-Z0-9_]+$/.test(value);
}

export function webhookConfigResponse<T extends { secretEnv: unknown }>(hook: T) {
  const { secretEnv, ...config } = hook;
  return { ...config, signed: Boolean(secretEnv) };
}

export async function triggerTableWebhooks(
  tableId: string,
  eventType: WebhookEventType,
  items: unknown[],
  change?: WebhookChange,
  database: Pick<typeof db, 'select' | 'execute'> = db,
): Promise<void> {
  if (!items.length) return;

  const hooks = await database.select().from(schema.webhooks)
    .where(and(eq(schema.webhooks.tableId, tableId), eq(schema.webhooks.isActive, true)));
  const subscribers = hooks.filter((hook) =>
    (hook.events.includes(eventType) || hook.events.includes('*')) &&
    (!hook.watchFields.length || hook.watchFields.some((field) => change?.changed_fields.includes(field)))
  );
  if (!subscribers.length) return;

  const payload: WebhookPayload = {
    event_id: randomUUID(),
    event_type: eventType,
    table_id: tableId,
    items,
    timestamp: new Date().toISOString(),
    changed_fields: change?.changed_fields ?? [],
    old: change?.old ?? [],
    ...(change && { actor: change.actor }),
  };
  const body = JSON.stringify(payload);
  const deliveries = subscribers.map((hook) => sql`(${hook.id}, ${body})`);
  await database.execute(sql`
    INSERT INTO webhook_deliveries (webhook_id, payload) VALUES ${sql.join(deliveries, sql`, `)}
  `);
}

async function send(hook: Hook, body: string, eventType: string, eventId: string) {
  if (!allowedWebhookUrl(hook.url)) throw new Error('WEBHOOK_HOST_DENIED');
  const headers = new Headers(hook.headers);
  headers.delete('host');
  headers.set('Content-Type', 'application/json');
  headers.set('User-Agent', 'FluxTable-Webhook/1.0');
  headers.set('X-BaserowLite-Event', eventType);
  headers.set('X-BaserowLite-Event-Id', eventId);
  headers.delete('X-FluxTable-Signature');
  if (hook.secretEnv) {
    const secret = validWebhookSecretEnv(hook.secretEnv) ? process.env[hook.secretEnv] : undefined;
    if (!secret) throw new Error('SIGNING_SECRET_UNAVAILABLE');
    headers.set('X-FluxTable-Signature', 'sha256=' + createHmac('sha256', secret).update(body).digest('hex'));
  }
  return fetch(hook.url, {
    method: 'POST',
    headers,
    body,
    signal: AbortSignal.timeout(5000),
    redirect: 'error',
  });
}

export async function drainWebhookQueue() {
  // Una concesión recupera entregas interrumpidas y permite varios workers.
  // Si hubo una caída después del POST, el receptor deduplica por event_id.
  const { rows } = await db.execute<Delivery>(sql`
    WITH due AS (
      SELECT id FROM webhook_deliveries
      WHERE dead_at IS NULL AND available_at <= now()
        AND (lease_until IS NULL OR lease_until <= now())
      ORDER BY available_at, id LIMIT 10 FOR UPDATE SKIP LOCKED
    )
    UPDATE webhook_deliveries AS d
    SET lease_until = now() + interval '30 seconds', lease_id = gen_random_uuid()
    FROM due WHERE d.id = due.id
    RETURNING d.id, d.webhook_id, d.payload, d.failures, d.lease_id
  `);
  await Promise.all(rows.map(deliver));
}

async function deliver(delivery: Delivery) {
  const claim = sql`id = ${delivery.id} AND lease_id = ${delivery.lease_id}`;
  let failure = 'DELIVERY_FAILED';
  try {
    const hook = await db.query.webhooks.findFirst({
      where: eq(schema.webhooks.id, delivery.webhook_id),
    });
    if (!hook || !hook.isActive) {
      await db.execute(sql`DELETE FROM webhook_deliveries WHERE ${claim}`);
      return;
    }
    const payload = JSON.parse(delivery.payload) as WebhookPayload;
    const response = await send(hook, delivery.payload, payload.event_type, payload.event_id);
    void response.body?.cancel().catch(() => {});
    if (response.ok) {
      await db.execute(sql`DELETE FROM webhook_deliveries WHERE ${claim}`);
      return;
    }
    failure = `HTTP_${response.status}`;
  } catch (error) {
    if (error instanceof Error && error.message === 'SIGNING_SECRET_UNAVAILABLE') {
      failure = error.message;
    }
  }
  const delay = retrySeconds[delivery.failures];
  if (delay === undefined) {
    await db.execute(sql`UPDATE webhook_deliveries
      SET failures = failures + 1, dead_at = now(), lease_until = NULL, lease_id = NULL, last_error = ${failure}
      WHERE ${claim}`);
    return;
  }
  await db.execute(sql`UPDATE webhook_deliveries
    SET failures = failures + 1, lease_until = NULL, lease_id = NULL, last_error = ${failure},
      available_at = now() + make_interval(secs => ${delay})
    WHERE ${claim}`);
}

export async function testWebhook(webhookId: string): Promise<{ success: boolean; status?: number; error?: string }> {
  try {
    const hook = await db.query.webhooks.findFirst({ where: eq(schema.webhooks.id, webhookId) });
    if (!hook) return { success: false, error: 'WEBHOOK_NOT_FOUND' };

    const eventId = randomUUID();
    const eventType = 'test.ping';
    const body = JSON.stringify({
      event_id: eventId,
      event_type: eventType,
      table_id: hook.tableId,
      items: [],
      timestamp: new Date().toISOString(),
    });
    const response = await send(hook, body, eventType, eventId);
    void response.body?.cancel().catch(() => {});
    return { success: response.ok, status: response.status };
  } catch {
    return { success: false, error: 'DELIVERY_FAILED' };
  }
}
