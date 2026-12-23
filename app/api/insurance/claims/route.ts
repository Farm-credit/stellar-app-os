import { NextResponse } from 'next/server';
import { listClaims, submitClaim } from '@/lib/insurance/store';
import type { LossType, SubmitClaimInput } from '@/lib/insurance/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** GET /api/insurance/claims?holder=…&policyId=… — tracked claims. */
export function GET(request: Request): NextResponse {
  const { searchParams } = new URL(request.url);
  return NextResponse.json({
    claims: listClaims({
      holder: searchParams.get('holder') ?? undefined,
      policyId: searchParams.get('policyId') ?? undefined,
    }),
  });
}

/** POST /api/insurance/claims — file a documented loss claim. */
export async function POST(request: Request): Promise<NextResponse> {
  try {
    const body = (await request.json()) as Partial<SubmitClaimInput>;
    if (typeof body.policyId !== 'string' || typeof body.holder !== 'string') {
      return NextResponse.json({ error: 'policyId and holder are required.' }, { status: 400 });
    }
    if (typeof body.lossType !== 'string' || typeof body.incidentDate !== 'string') {
      return NextResponse.json(
        { error: 'lossType and incidentDate are required.' },
        { status: 400 }
      );
    }
    if (typeof body.description !== 'string' || !Array.isArray(body.evidence)) {
      return NextResponse.json(
        { error: 'description and evidence are required.' },
        { status: 400 }
      );
    }

    const claim = submitClaim({
      policyId: body.policyId,
      holder: body.holder,
      lossType: body.lossType as LossType,
      incidentDate: body.incidentDate,
      description: body.description,
      evidence: body.evidence,
    });
    return NextResponse.json({ claim }, { status: 201 });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Unable to submit the claim.' },
      { status: 400 }
    );
  }
}
