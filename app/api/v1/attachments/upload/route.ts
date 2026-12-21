import { signedAttachmentUrl } from '@/lib/storage/attachment-url';
import { NextRequest, NextResponse } from 'next/server';
import { defaultStorage } from '@/lib/storage';
import { attachmentType } from '@/lib/storage/attachment-type';
import { db, schema } from '@/db';
import { requireAuth } from '@/lib/auth/auth-guard';
import { authorizeAttachment } from '@/lib/auth/attachment-access';

const MAX_FILE_SIZE = 10 * 1024 * 1024;

export async function POST(req: NextRequest) {
  const auth = await requireAuth(req);
  if (!auth.authenticated) return auth.response;
  const form = await req.formData().catch(() => null);
  const file = form?.get('file');
  const recordId = form?.get('recordId');
  const fieldId = form?.get('fieldId');
  if (!file || typeof file === 'string') {
    return NextResponse.json({ error: 'NO_FILE_PROVIDED', message: 'Falta el archivo' }, { status: 400 });
  }
  if (!recordId || !fieldId || typeof recordId !== 'string' || typeof fieldId !== 'string') {
    return NextResponse.json({ error: 'MISSING_TARGET', message: 'Indica el registro y el campo' }, { status: 400 });
  }
  if (file.size > MAX_FILE_SIZE) {
    return NextResponse.json({ error: 'FILE_TOO_LARGE', message: 'El límite es 10 MB' }, { status: 413 });
  }
  const denied = await authorizeAttachment(auth.user, recordId, fieldId, 'editor');
  if (denied) return denied;

  const buffer = Buffer.from(await file.arrayBuffer());
  const mimeType = attachmentType(buffer, file.name);
  if (!mimeType) {
    return NextResponse.json({ error: 'INVALID_FILE_SIGNATURE', message: 'Tipo o contenido no permitido' }, { status: 400 });
  }

  try {
    const { safeFilename, fileSize, storagePath } = await defaultStorage.upload(buffer, file.name, mimeType);
    const metadata = { filename: file.name, safeFilename, fileSize, mimeType, isImage: mimeType.startsWith('image/') };
    const [created] = await db.insert(schema.recordAttachments)
      .values({ recordId, fieldId, storagePath, ...metadata })
      .returning({ id: schema.recordAttachments.id });
    return NextResponse.json({
      id: created.id, ...metadata, url: signedAttachmentUrl({ id: created.id, recordId, fieldId }),
    }, { status: 201, headers: { 'Cache-Control': 'private, no-store' } });
  } catch {
    return NextResponse.json({ error: 'UPLOAD_FAILED', message: 'Error al guardar el archivo' }, { status: 500 });
  }
}
