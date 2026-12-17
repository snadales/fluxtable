import { createHmac, timingSafeEqual } from 'node:crypto';
import {
  INodeType,
  INodeTypeDescription,
  IWebhookFunctions,
  IWebhookResponseData,
  NodeConnectionTypes,
} from 'n8n-workflow';

export class FluxTableTrigger implements INodeType {
  description: INodeTypeDescription = {
    displayName: 'FluxTable Trigger',
    name: 'fluxTableTrigger',
    icon: 'file:fluxtable.svg',
    group: ['trigger'],
    version: [1, 2],
    defaults: {
      name: 'FluxTable Trigger',
    },
    credentials: [{
      name: 'fluxTableWebhook',
      required: true,
      displayOptions: { show: { '@version': [2] } },
    }],
    description: 'Dispara un workflow en n8n instantáneamente cuando ocurren cambios de datos en FluxTable',
    inputs: [],
    outputs: [NodeConnectionTypes.Main],
    webhooks: [
      {
        name: 'default',
        httpMethod: 'POST',
        responseMode: 'onReceived',
        path: 'webhook',
        rawBody: true,
      },
    ],
    properties: [
      {
        displayName: 'Instrucciones',
        name: 'notice',
        type: 'notice',
        default: 'Copia la URL del Webhook generada arriba y pégala en FluxTable abriendo la tabla > botón "Webhooks" > "Nuevo Webhook".',
      },
      {
        displayName: 'Eventos Filtrados',
        name: 'events',
        type: 'multiOptions',
        options: [
          { name: 'Fila Creada (rows.created)', value: 'rows.created' },
          { name: 'Fila Actualizada (rows.updated)', value: 'rows.updated' },
          { name: 'Fila Eliminada (rows.deleted)', value: 'rows.deleted' },
        ],
        default: ['rows.created', 'rows.updated', 'rows.deleted'],
        description: 'Eventos que activarán el flujo',
      },
    ],
  };

  async webhook(this: IWebhookFunctions): Promise<IWebhookResponseData> {
    const req = this.getRequestObject();
    let body = req.body;
    if (this.getNode().typeVersion >= 2) {
      const credentials = await this.getCredentials('fluxTableWebhook');
      const signature = req.headers['x-fluxtable-signature'];
      const raw = req.rawBody;
      if (!verifyFluxTableSignature(raw, signature, credentials.signingSecret)) {
        this.getResponseObject().status(403).json({ error: 'INVALID_FLUXTABLE_SIGNATURE' });
        return { noWebhookResponse: true };
      }
      try {
        body = JSON.parse(raw.toString('utf8'));
      } catch {
        this.getResponseObject().status(400).json({ error: 'INVALID_FLUXTABLE_PAYLOAD' });
        return { noWebhookResponse: true };
      }
      if (!body || typeof body.event_type !== 'string' || typeof body.event_id !== 'string' ||
          !Array.isArray(body.items)) {
        this.getResponseObject().status(400).json({ error: 'INVALID_FLUXTABLE_PAYLOAD' });
        return { noWebhookResponse: true };
      }
    }
    const selectedEvents = this.getNodeParameter('events', []) as string[];

    const eventType = body?.event_type ?? body?.event;
    if (selectedEvents.length > 0 && !selectedEvents.includes(eventType)) {
      return {
        workflowData: [[]],
      };
    }

    return {
      workflowData: [this.helpers.returnJsonArray(body || {})],
    };
  }
}

export function verifyFluxTableSignature(raw: unknown, signature: unknown, secret: unknown): boolean {
  if (!Buffer.isBuffer(raw) || raw.length > 1024 * 1024 ||
      typeof secret !== 'string' || !secret ||
      typeof signature !== 'string' || !/^sha256=[a-f0-9]{64}$/.test(signature)) {
    return false;
  }
  const expected = createHmac('sha256', secret).update(raw).digest();
  return timingSafeEqual(expected, Buffer.from(signature.slice(7), 'hex'));
}
