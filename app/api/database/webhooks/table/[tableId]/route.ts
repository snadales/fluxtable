import { NextRequest, NextResponse } from 'next/server';
import { db, schema } from '@/db';
import { eq } from 'drizzle-orm';
import { authorizeTable } from '@/lib/auth/database-access';
import { allowedWebhookUrl, validWebhookSecretEnv, webhookConfigResponse } from '@/lib/webhook-dispatcher';

interface RouteContext {
  params: Promise<{ tableId: string }>;
}

// GET: Listar webhooks de la tabla
export async function GET(req: NextRequest, context: RouteContext) {
  try {
    const { tableId: rawTableId } = await context.params;
    const access = await authorizeTable(req, rawTableId, 'admin');
    if (!access.authenticated) return access.response;
    const { tableId } = access;

    const tableWebhooks = await db
      .select()
      .from(schema.webhooks)
      .where(eq(schema.webhooks.tableId, tableId as any))
      .orderBy(schema.webhooks.createdAt);

    return NextResponse.json(tableWebhooks.map(webhookConfigResponse));
  } catch {
    return NextResponse.json({ error: 'WEBHOOK_CONFIGURATION_FAILED' }, { status: 500 });
  }
}

// POST: Crear nuevo webhook para la tabla
export async function POST(req: NextRequest, context: RouteContext) {
  try {
    const { tableId: rawTableId } = await context.params;
    const access = await authorizeTable(req, rawTableId, 'admin');
    if (!access.authenticated) return access.response;
    const { tableId } = access;

    const body = await req.json();
    const { name, url, events, headers, requestType, secretEnv, watchFields } = body;
    if (secretEnv != null && access.actor.actorType !== 'user') {
      return NextResponse.json({ error: 'SIGNED_WEBHOOK_REQUIRES_USER' }, { status: 403 });
    }
    if (!allowedWebhookUrl(url)) {
      return NextResponse.json({ error: 'WEBHOOK_HOST_DENIED', message: 'Destino HTTPS no autorizado' }, { status: 400 });
    }
    if ((secretEnv != null && !validWebhookSecretEnv(secretEnv)) ||
        (watchFields !== undefined && (!Array.isArray(watchFields) ||
          !watchFields.every((field: unknown) => typeof field === 'string' && field.length > 0)))) {
      return NextResponse.json({ error: 'INVALID_WEBHOOK_CONFIGURATION' }, { status: 400 });
    }

    if (!url || !name) {
      return NextResponse.json(
        { error: 'INVALID_WEBHOOK', message: 'Nombre y URL son requeridos' },
        { status: 400 }
      );
    }

    const [created] = await db
      .insert(schema.webhooks)
      .values({
        tableId: tableId as any,
        name,
        url,
        events: events || ['rows.created', 'rows.updated', 'rows.deleted'],
        requestType: requestType || 'POST',
        headers: headers || {},
        secretEnv: secretEnv ?? null,
        watchFields: watchFields ?? [],
        isActive: true,
      })
      .returning();

    return NextResponse.json(webhookConfigResponse(created), { status: 201 });
  } catch {
    return NextResponse.json({ error: 'WEBHOOK_CONFIGURATION_FAILED' }, { status: 500 });
  }
}
