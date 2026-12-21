import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

type Target = { id: string; recordId: string; fieldId: string };
const lifetime = 600;
const processState = globalThis as typeof globalThis & { attachmentKey?: Buffer };

function signature({ id, recordId, fieldId }: Target, expires: number) {
  // Una sola instancia puede usar una clave efímera. Las réplicas deben compartir la clave.
  const key = process.env.FLUXTABLE_ATTACHMENT_SECRET || (processState.attachmentKey ??= randomBytes(32));
  return createHmac('sha256', key)
    .update(JSON.stringify(['attachment-v1', id, recordId, fieldId, expires])).digest('hex');
}

export function signedAttachmentUrl(target: Target) {
  const expires = Math.floor(Date.now() / 1000) + lifetime;
  return `/api/v1/attachments/${target.id}?expires=${expires}&signature=${signature(target, expires)}`;
}

export function validAttachmentUrl(target: Target, params: URLSearchParams) {
  const now = Math.floor(Date.now() / 1000);
  const expires = Number(params.get('expires'));
  const mac = params.get('signature') ?? '';
  return params.getAll('signature').length === 1 && params.getAll('expires').length === 1 &&
    Number.isSafeInteger(expires) && expires > now && expires <= now + lifetime &&
    /^[a-f0-9]{64}$/.test(mac) &&
    timingSafeEqual(Buffer.from(mac), Buffer.from(signature(target, expires)));
}
