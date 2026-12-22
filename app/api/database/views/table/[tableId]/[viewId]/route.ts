import { NextRequest } from 'next/server';
import { changeView } from '@/lib/saved-views';

interface Context {
  params: Promise<{ tableId: string; viewId: string }>;
}

export async function PATCH(req: NextRequest, { params }: Context) {
  const { tableId, viewId } = await params;
  return changeView(req, tableId, viewId);
}

export const DELETE = PATCH;
