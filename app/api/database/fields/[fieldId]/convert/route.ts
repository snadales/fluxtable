import { NextRequest } from 'next/server';
import { convertColumn } from '@/lib/convert-column';

export async function POST(req: NextRequest, { params }: { params: Promise<{ fieldId: string }> }) {
  return convertColumn(req, (await params).fieldId, await req.json().catch(() => null));
}
