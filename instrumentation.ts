export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs' || process.env.NEXT_PHASE === 'phase-production-build') return;

  const { drainWebhookQueue } = await import('./lib/webhook-dispatcher');
  const runtime = globalThis as typeof globalThis & { fluxTableWebhookWorker?: NodeJS.Timeout };
  if (runtime.fluxTableWebhookWorker) return;

  let running = false;
  let retryAt = 0;
  runtime.fluxTableWebhookWorker = setInterval(async () => {
    if (running || Date.now() < retryAt) return;
    running = true;
    try {
      await drainWebhookQueue();
    } catch {
      retryAt = Date.now() + 30_000;
      console.error('[Webhooks] No se pudo procesar la cola persistente');
    } finally {
      running = false;
    }
  }, 1000);
  runtime.fluxTableWebhookWorker.unref();
}
