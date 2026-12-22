import { NextResponse } from 'next/server';
import { listInsurablePlots } from '@/lib/insurance/plots';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** GET /api/insurance/plots — active reforestation plots open for coverage. */
export function GET(): NextResponse {
  return NextResponse.json({ plots: listInsurablePlots() });
}
