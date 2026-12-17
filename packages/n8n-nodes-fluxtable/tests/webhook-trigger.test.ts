import { createHmac } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import type { IWebhookFunctions } from 'n8n-workflow';
import { FluxTableTrigger, verifyFluxTableSignature } from '../nodes/FluxTable/FluxTableTrigger.node';

const secret = 'solo-pruebas-sinteticas';
const raw = Buffer.from('{"event_id":"evt-1", "event_type":"rows.updated","items":[]}');
const signature = 'sha256=' + createHmac('sha256', secret).update(raw).digest('hex');

function context(events: string[], header: string | undefined, typeVersion = 2) {
  const status = vi.fn().mockReturnValue({ json: vi.fn() });
  const request = { rawBody: raw, headers: { 'x-fluxtable-signature': header }, body: JSON.parse(raw.toString()) };
  return {
    status,
    value: {
      getRequestObject: () => request,
      getResponseObject: () => ({ status }),
      getNode: () => ({ typeVersion }),
      getCredentials: async () => ({ signingSecret: secret }),
      getNodeParameter: () => events,
      helpers: { returnJsonArray: (json: object) => [{ json }] },
    } as unknown as IWebhookFunctions,
  };
}

describe('FluxTable Trigger', () => {
  it('verifica los bytes exactos y rechaza modificaciones o configuraciones incompletas', () => {
    expect(verifyFluxTableSignature(raw, signature, secret)).toBe(true);
    expect(verifyFluxTableSignature(Buffer.from(raw.toString().replace(' ', '')), signature, secret)).toBe(false);
    expect(verifyFluxTableSignature(raw, signature, '')).toBe(false);
    expect(verifyFluxTableSignature(raw, ['malformada'], secret)).toBe(false);
  });

  it('responde 403 con firma ausente, antes de entregar datos al workflow', async () => {
    const request = context(['rows.updated'], undefined);
    await expect(new FluxTableTrigger().webhook.call(request.value)).resolves.toEqual({ noWebhookResponse: true });
    expect(request.status).toHaveBeenCalledWith(403);
  });

  it('filtra por event_type después de autenticar con HMAC', async () => {
    const request = context(['rows.created'], signature);
    await expect(new FluxTableTrigger().webhook.call(request.value)).resolves.toEqual({ workflowData: [[]] });
    const subscribed = context(['rows.updated'], signature);
    const result = await new FluxTableTrigger().webhook.call(subscribed.value);
    expect(result.workflowData?.[0][0].json).toMatchObject({ event_id: 'evt-1', event_type: 'rows.updated' });
  });

  it('mantiene el contrato de los nodos v1 existentes y aplica el filtro corregido', async () => {
    const request = context(['rows.created'], undefined, 1);
    await expect(new FluxTableTrigger().webhook.call(request.value)).resolves.toEqual({ workflowData: [[]] });
    expect(request.status).not.toHaveBeenCalled();
  });
});
