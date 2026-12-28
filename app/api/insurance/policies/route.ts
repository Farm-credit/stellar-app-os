import { NextResponse } from 'next/server';
import { bindPolicy, listPolicies } from '@/lib/insurance/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** GET /api/insurance/policies?holder=… — policies for one policyholder. */
export function GET(request: Request): NextResponse {
  const { searchParams } = new URL(request.url);
  const holder = searchParams.get('holder') ?? undefined;
  return NextResponse.json({ policies: listPolicies(holder) });
}

/** POST /api/insurance/policies — bind coverage for an active plot. */
export async function POST(request: Request): Promise<NextResponse> {
  try {
    const body = (await request.json()) as {
      holder?: unknown;
      plotId?: unknown;
      coverageAmountUsd?: unknown;
    };
    if (typeof body.holder !== 'string' || typeof body.plotId !== 'string') {
      return NextResponse.json({ error: 'holder and plotId are required.' }, { status: 400 });
    }
    const policy = bindPolicy({
      holder: body.holder,
      plotId: body.plotId,
      coverageAmountUsd: Number(body.coverageAmountUsd),
    });
    return NextResponse.json({ policy }, { status: 201 });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Unable to bind coverage.' },
      { status: 400 }
    );
  }
}
