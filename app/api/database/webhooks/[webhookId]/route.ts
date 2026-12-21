import { NextRequest, NextResponse } from 'next/server';
import { db, schema } from '@/db';
import { eq } from 'drizzle-orm';
import { authorizeTable } from '@/lib/auth/database-access';
import { allowedWebhookUrl, validWebhookSecretEnv, webhookConfigResponse } from '@/lib/webhook-dispatcher';

interface RouteContext {
  params: Promise<{ webhookId: string }>;
}

// GET: Obtener webhook individual
export async function GET(req: NextRequest, context: RouteContext) {
  try {
    const { webhookId } = await context.params;
    const webhook = await db.query.webhooks.findFirst({
      where: eq(schema.webhooks.id, webhookId as any),
    });

    if (!webhook) {
      return NextResponse.json({ error: 'WEBHOOK_NOT_FOUND' }, { status: 404 });
    }

    const access = await authorizeTable(req, webhook.tableId, 'admin');
    if (!access.authenticated) return access.response;
    return NextResponse.json(webhookConfigResponse(webhook));
  } catch {
    return NextResponse.json({ error: 'WEBHOOK_CONFIGURATION_FAILED' }, { status: 500 });
  }
}

// PATCH: Actualizar webhook
export async function PATCH(req: NextRequest, context: RouteContext) {
  try {
    const { webhookId } = await context.params;
    const webhook = await db.query.webhooks.findFirst({
      where: eq(schema.webhooks.id, webhookId),
    });
    if (!webhook) return NextResponse.json({ error: 'WEBHOOK_NOT_FOUND' }, { status: 404 });
    const access = await authorizeTable(req, webhook.tableId, 'admin');
    if (!access.authenticated) return access.response;
    const body = await req.json();
    if (body.url !== undefined && !allowedWebhookUrl(body.url)) {
      return NextResponse.json({ error: 'WEBHOOK_HOST_DENIED', message: 'Destino HTTPS no autorizado' }, { status: 400 });
    }
    if ((webhook.secretEnv || body.secretEnv != null) && access.actor.actorType !== 'user') {
      return NextResponse.json({ error: 'SIGNED_WEBHOOK_REQUIRES_USER' }, { status: 403 });
    }
    if ((body.secretEnv != null && !validWebhookSecretEnv(body.secretEnv)) ||
        (body.watchFields !== undefined && (!Array.isArray(body.watchFields) ||
          !body.watchFields.every((field: unknown) => typeof field === 'string' && field.length > 0)))) {
      return NextResponse.json({ error: 'INVALID_WEBHOOK_CONFIGURATION' }, { status: 400 });
    }

    const updateFields: Record<string, any> = {
      updatedAt: new Date(),
    };

    if (body.name !== undefined) updateFields.name = body.name;
    if (body.url !== undefined) updateFields.url = body.url;
    if (body.events !== undefined) updateFields.events = body.events;
    if (body.headers !== undefined) updateFields.headers = body.headers;
    if (body.isActive !== undefined) updateFields.isActive = body.isActive;
    if (body.secretEnv !== undefined) updateFields.secretEnv = body.secretEnv;
    if (body.watchFields !== undefined) updateFields.watchFields = body.watchFields;

    const [updated] = await db
      .update(schema.webhooks)
      .set(updateFields)
      .where(eq(schema.webhooks.id, webhookId as any))
      .returning();

    if (!updated) {
      return NextResponse.json({ error: 'WEBHOOK_NOT_FOUND' }, { status: 404 });
    }

    return NextResponse.json(webhookConfigResponse(updated));
  } catch {
    return NextResponse.json({ error: 'WEBHOOK_CONFIGURATION_FAILED' }, { status: 500 });
  }
}

// DELETE: Eliminar webhook
export async function DELETE(req: NextRequest, context: RouteContext) {
  try {
    const { webhookId } = await context.params;

    const webhook = await db.query.webhooks.findFirst({
      where: eq(schema.webhooks.id, webhookId),
    });
    if (!webhook) return new NextResponse(null, { status: 204 });
    const access = await authorizeTable(req, webhook.tableId, 'admin');
    if (!access.authenticated) return access.response;
    if (webhook.secretEnv && access.actor.actorType !== 'user') {
      return NextResponse.json({ error: 'SIGNED_WEBHOOK_REQUIRES_USER' }, { status: 403 });
    }
    await db.delete(schema.webhooks).where(eq(schema.webhooks.id, webhookId));

    return new NextResponse(null, { status: 204 });
  } catch {
    return NextResponse.json({ error: 'WEBHOOK_CONFIGURATION_FAILED' }, { status: 500 });
  }
}
