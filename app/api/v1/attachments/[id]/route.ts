import { signedAttachmentUrl, validAttachmentUrl } from '@/lib/storage/attachment-url';
import { NextRequest, NextResponse } from 'next/server';
import { defaultStorage } from '@/lib/storage';
import { attachmentType } from '@/lib/storage/attachment-type';
import { requireAuth } from '@/lib/auth/auth-guard';
import { authorizeAttachment, missingAttachment } from '@/lib/auth/attachment-access';
import { isUuid } from '@/lib/auth/database-access';
import { db, schema } from '@/db';
import { eq } from 'drizzle-orm';

type Context = { params: Promise<{ id: string }> };

async function resolveAttachment(req: NextRequest, { params }: Context) {
  const auth = await requireAuth(req);
  if (!auth.authenticated) return auth.response;
  const { id } = await params;
  if (!isUuid(id)) return missingAttachment();
  const attachment = await db.query.recordAttachments.findFirst({
    where: eq(schema.recordAttachments.id, id),
  });
  if (!attachment) return missingAttachment();
  const { recordId, fieldId } = attachment;
  const denied = await authorizeAttachment(auth.user, recordId, fieldId, 'viewer');
  if (denied) return denied;

  return attachment;
}

// Renueva una URL sin volver a subir el archivo.
export async function POST(req: NextRequest, context: Context) {
  const target = await resolveAttachment(req, context);
  if (target instanceof Response) return target;
  return NextResponse.json({ url: signedAttachmentUrl(target) }, {
    headers: { 'Cache-Control': 'private, no-store' },
  });
}

export async function GET(req: NextRequest, context: Context) {
  const target = await resolveAttachment(req, context);
  if (target instanceof Response) return target;
  // Se conserva el GET privado por UUID. Una firma presentada siempre se verifica.
  const params = req.nextUrl.searchParams;
  if ((params.has('signature') || params.has('expires')) && !validAttachmentUrl(target, params)) {
    return missingAttachment();
  }
  const { storagePath, filename } = target;
  try {
    const buffer = await defaultStorage.read(storagePath);
    const mime = attachmentType(buffer, filename) ?? 'application/octet-stream';
    const disposition = mime.startsWith('image/') ? 'inline' : 'attachment';
    return new NextResponse(new Uint8Array(buffer), {
      headers: {
        'Content-Type': mime,
        'Content-Disposition': `${disposition}; filename="${encodeURIComponent(filename)}"`,
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; sandbox",
      },
    });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return missingAttachment();
    return NextResponse.json({ error: 'RETRIEVAL_FAILED' }, { status: 500 });
  }
}
