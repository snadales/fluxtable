import { NextRequest, NextResponse } from 'next/server';
import { readCard } from '@/lib/public/dashboard';
import { publicHeaders } from '@/lib/public/links';

type Context = { params: Promise<{ token: string; cardId: string }> };

export async function GET(req: NextRequest, { params }: Context) {
  // En esta versión ninguna tarjeta declara parámetros editables por el visitante.
  if (req.nextUrl.search) return new NextResponse(null, { status: 400, headers: publicHeaders });
  const { token, cardId } = await params;
  const result = await readCard(token, cardId);
  return result.status === 200 ? NextResponse.json(result.data, { headers: publicHeaders })
    : new NextResponse(null, { status: result.status, headers: publicHeaders });
}
