import { NextResponse } from 'next/server';
import { quoteForPlot } from '@/lib/insurance/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** POST /api/insurance/quotes — quote premium and reserve for a plot. */
export async function POST(request: Request): Promise<NextResponse> {
  try {
    const body = (await request.json()) as {
      plotId?: unknown;
      coverageAmountUsd?: unknown;
    };
    if (typeof body.plotId !== 'string' || !body.plotId.trim()) {
      return NextResponse.json({ error: 'plotId is required.' }, { status: 400 });
    }
    const quote = quoteForPlot(body.plotId, Number(body.coverageAmountUsd));
    return NextResponse.json({ quote });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Unable to quote coverage.' },
      { status: 400 }
    );
  }
}
