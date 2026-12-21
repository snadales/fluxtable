import { NextRequest } from 'next/server';
import { createView } from '@/lib/saved-views';

export async function POST(req: NextRequest, { params }: { params: Promise<{ viewId: string }> }) {
  return createView(req, undefined, (await params).viewId);
}
