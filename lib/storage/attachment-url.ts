import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

type Target = { id: string; recordId: string; fieldId: string };
const lifetime = 600;
const processState = globalThis as typeof globalThis & { attachmentKey?: Buffer };

function signature({ id, recordId, fieldId }: Target, expires: number, linkHash?: string) {
  // Una sola instancia puede usar una clave efímera. Las réplicas deben compartir la clave.
  const key = process.env.FLUXTABLE_ATTACHMENT_SECRET || (processState.attachmentKey ??= randomBytes(32));
  return createHmac('sha256', key)
    .update(JSON.stringify(linkHash ? ['public-v1', linkHash, id, recordId, fieldId, expires]
      : ['attachment-v1', id, recordId, fieldId, expires])).digest('hex');
}

export function signedAttachmentUrl(target: Target) {
  const expires = Math.floor(Date.now() / 1000) + lifetime;
  return `/api/v1/attachments/${target.id}?expires=${expires}&signature=${signature(target, expires)}`;
}

export function validAttachmentUrl(target: Target, params: URLSearchParams, linkHash?: string) {
  const now = Math.floor(Date.now() / 1000);
  const expires = Number(params.get('expires'));
  const mac = params.get('signature') ?? '';
  return params.getAll('signature').length === 1 && params.getAll('expires').length === 1 &&
    Number.isSafeInteger(expires) && expires > now && expires <= now + lifetime &&
    /^[a-f0-9]{64}$/.test(mac) &&
    timingSafeEqual(Buffer.from(mac), Buffer.from(signature(target, expires, linkHash)));
}

export function publicAttachmentUrl(target: Target, link: { id: string; tokenHash: string }, origin: URL) {
  const expires = Math.floor(Date.now() / 1000) + lifetime;
  const url = new URL('/api/public/attachments/' + target.id, origin);
  url.searchParams.set('link', link.id);
  url.searchParams.set('expires', String(expires));
  url.searchParams.set('signature', signature(target, expires, link.tokenHash));
  return url.href;
}
