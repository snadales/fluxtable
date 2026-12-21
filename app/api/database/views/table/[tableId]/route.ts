import { NextRequest } from 'next/server';
import { createView, getViews } from '@/lib/saved-views';

interface Context {
  params: Promise<{ tableId: string }>;
}

export async function GET(req: NextRequest, { params }: Context) {
  return getViews(req, (await params).tableId);
}

export async function POST(req: NextRequest, { params }: Context) {
  return createView(req, (await params).tableId);
}
