import { NextResponse } from 'next/server';
import { isAdminRequest } from '@/lib/auth/admin';
import { appealDecisionSchema } from '@/lib/planter-blacklist/schemas';
import { BlacklistError } from '@/lib/planter-blacklist/errors';
import { reviewBlacklistAppeal } from '@/lib/planter-blacklist/service';

export const runtime = 'nodejs';

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const isAdmin = await isAdminRequest();
  if (!isAdmin) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON request body' }, { status: 400 });
  }

  const parsed = appealDecisionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: 'Validation failed',
        details: parsed.error.issues.map((i) => ({
          path: i.path.join('.'),
          message: i.message,
        })),
      },
      { status: 400 }
    );
  }

  try {
    const { id } = await params;
    const result = await reviewBlacklistAppeal({
      appealId: id,
      decision: parsed.data.decision,
      txHash: parsed.data.txHash,
      reviewerAddress: parsed.data.reviewerAddress,
      notes: parsed.data.notes,
    });

    return NextResponse.json({
      success: true,
      message:
        parsed.data.decision === 'reinstate'
          ? 'Planter reinstated and blacklist flag removed.'
          : 'Blacklist flag upheld.',
      appeal: result.appeal,
      flag: result.flag,
      proof: result.proof,
    });
  } catch (error) {
    if (error instanceof BlacklistError) {
      return NextResponse.json(
        { success: false, error: error.message, code: error.code },
        { status: error.status }
      );
    }
    return NextResponse.json(
      { success: false, error: error instanceof Error ? error.message : 'Failed to review appeal' },
      { status: 500 }
    );
  }
}
