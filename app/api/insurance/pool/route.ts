import { NextResponse } from 'next/server';
import { fundPool, getPoolMetrics } from '@/lib/insurance/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** GET /api/insurance/pool — utilization and reserve backing. */
export function GET(): NextResponse {
  return NextResponse.json({ pool: getPoolMetrics() });
}

/** POST /api/insurance/pool — underwriter top-up. */
export async function POST(request: Request): Promise<NextResponse> {
  try {
    const body = (await request.json()) as { amountUsd?: unknown };
    const amountUsd = Number(body.amountUsd);
    return NextResponse.json({ pool: fundPool(amountUsd) }, { status: 201 });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Unable to fund the pool.' },
      { status: 400 }
    );
  }
}
