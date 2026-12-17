import type { ICredentialType, INodeProperties } from 'n8n-workflow';

export class FluxTableWebhook implements ICredentialType {
  name = 'fluxTableWebhook';
  displayName = 'FluxTable Webhook';
  documentationUrl = 'https://wiki.yarken.cl';
  properties: INodeProperties[] = [{
    displayName: 'Secreto de firma',
    name: 'signingSecret',
    type: 'string',
    typeOptions: { password: true },
    default: '',
    required: true,
  }];
}
