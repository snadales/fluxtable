import { NextRequest, NextResponse } from 'next/server';
import { toCsv } from '@/lib/csv';
import { cellText, readView } from '@/lib/public/read';
import { publicHeaders } from '@/lib/public/view';

export async function GET(req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const search = req.nextUrl.searchParams;
  const csv = search.get('format') === 'csv';
  const result = await readView(token, search.get('q') ?? '', csv);
  if (result.status !== 200) return new NextResponse(null, { status: result.status, headers: publicHeaders });
  if (csv) return new NextResponse(toCsv(result.data.columns,
    result.data.rows.map(row => row.map(cellText)), result.numericColumns), { headers: {
    ...publicHeaders, 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="vista.csv"',
    'X-Results-Truncated': String(result.data.truncated),
  } });
  return NextResponse.json(result.data, { headers: publicHeaders });
}
