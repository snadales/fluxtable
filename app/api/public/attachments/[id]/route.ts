import { NextRequest, NextResponse } from 'next/server';
import { countDownload, resolveFile } from '@/lib/public/read';
import { publicHeaders } from '@/lib/public/view';
import { attachmentOrigin } from '@/lib/public/origin';
import { defaultStorage } from '@/lib/storage';
import { attachmentType } from '@/lib/storage/attachment-type';

const denied = (status = 404) => new NextResponse(null, { status, headers: publicHeaders });

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const origin = attachmentOrigin();
  const host = req.headers.get('host') ?? req.nextUrl.host;
  if (!origin || host.toLowerCase() !== origin.host) return denied();
  const access = await resolveFile((await params).id, req.nextUrl.searchParams);
  if (access.status !== 200) return denied(access.status);
  const { file, link } = access;
  try {
    const bytes = await defaultStorage.read(file.storagePath);
    const type = attachmentType(bytes, file.filename) ?? 'application/octet-stream';
    if (!await countDownload(link)) return denied();
    return new NextResponse(new Uint8Array(bytes), { headers: {
      ...publicHeaders,
      'Content-Type': type,
      'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(file.filename).replace(/'/g, '%27')}`,
      'Content-Security-Policy': "default-src 'none'; sandbox",
    } });
  } catch {
    return denied();
  }
}
