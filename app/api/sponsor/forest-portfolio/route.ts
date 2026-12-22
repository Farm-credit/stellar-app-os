import { type NextRequest, NextResponse } from 'next/server';
import { getSponsorForestPortfolio } from '@/lib/portfolio/sponsor-forest-source';

export const runtime = 'nodejs';

/** Public demo registry data only, equivalent to the public tree profiles. */
export function GET(request: NextRequest) {
  const sponsor = request.nextUrl.searchParams.get('sponsor')?.trim();
  if (!sponsor || sponsor.length > 128) {
    return NextResponse.json({ error: 'A sponsor address is required' }, { status: 400 });
  }
  return NextResponse.json(getSponsorForestPortfolio(sponsor), {
    headers: { 'Cache-Control': 'no-store' },
  });
}
