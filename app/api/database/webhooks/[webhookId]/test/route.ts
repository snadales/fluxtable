import { NextRequest, NextResponse } from 'next/server';
import { db, schema } from '@/db';
import { eq } from 'drizzle-orm';
import { authorizeTable } from '@/lib/auth/database-access';
import { testWebhook } from '@/lib/webhook-dispatcher';

interface RouteContext {
  params: Promise<{ webhookId: string }>;
}

export async function POST(req: NextRequest, context: RouteContext) {
  try {
    const { webhookId } = await context.params;
    const webhook = await db.query.webhooks.findFirst({
      where: eq(schema.webhooks.id, webhookId),
    });
    if (!webhook) return NextResponse.json({ error: 'WEBHOOK_NOT_FOUND' }, { status: 404 });
    const access = await authorizeTable(req, webhook.tableId, 'admin');
    if (!access.authenticated) return access.response;
    if (webhook.secretEnv && access.actor.actorType !== 'user') {
      return NextResponse.json({ error: 'SIGNED_WEBHOOK_REQUIRES_USER' }, { status: 403 });
    }
    const result = await testWebhook(webhookId);

    if (!result.success) {
      return NextResponse.json(
        { error: 'TEST_WEBHOOK_FAILED', message: result.error || 'Fallo al contactar el endpoint' },
        { status: 400 }
      );
    }

    return NextResponse.json({ success: true, status: result.status });
  } catch {
    return NextResponse.json({ error: 'TEST_WEBHOOK_FAILED' }, { status: 500 });
  }
}
