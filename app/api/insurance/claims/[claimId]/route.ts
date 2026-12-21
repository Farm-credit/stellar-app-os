import { timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';
import { getClaim, updateClaimStatus } from '@/lib/insurance/store';
import type { LossClaimStatus } from '@/lib/insurance/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type RouteParams = { params: Promise<{ claimId: string }> };

const ALLOWED_STATUSES: readonly LossClaimStatus[] = [
  'submitted',
  'under_review',
  'approved',
  'paid',
  'rejected',
];

function tokenMatches(header: string | null, expected: string): boolean {
  const supplied = header?.startsWith('Bearer ') ? header.slice('Bearer '.length) : '';
  const a = Buffer.from(supplied);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** GET /api/insurance/claims/:claimId — current payout status. */
export async function GET(_request: Request, { params }: RouteParams): Promise<NextResponse> {
  const { claimId } = await params;
  const claim = getClaim(claimId);
  if (!claim) return NextResponse.json({ error: 'Claim not found.' }, { status: 404 });
  return NextResponse.json({ claim });
}

/**
 * PATCH /api/insurance/claims/:claimId — verifier adjudication.
 *
 * Requires `Authorization: Bearer <INSURANCE_VERIFIER_SECRET>`.
 */
export async function PATCH(request: Request, { params }: RouteParams): Promise<NextResponse> {
  const secret = process.env.INSURANCE_VERIFIER_SECRET?.trim();
  if (!secret) {
    return NextResponse.json({ error: 'Claim adjudication is not configured.' }, { status: 503 });
  }
  if (!tokenMatches(request.headers.get('authorization'), secret)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { claimId } = await params;
  try {
    const body = (await request.json()) as {
      status?: unknown;
      reviewerNote?: unknown;
    };
    if (
      typeof body.status !== 'string' ||
      !ALLOWED_STATUSES.includes(body.status as LossClaimStatus)
    ) {
      return NextResponse.json({ error: 'A valid claim status is required.' }, { status: 400 });
    }
    const claim = updateClaimStatus(claimId, body.status as LossClaimStatus, {
      reviewerNote: typeof body.reviewerNote === 'string' ? body.reviewerNote : undefined,
    });
    return NextResponse.json({ claim });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Unable to update the claim.' },
      { status: 400 }
    );
  }
}
