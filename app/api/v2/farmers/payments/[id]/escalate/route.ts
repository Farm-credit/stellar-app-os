/**
 * POST /api/v2/farmers/payments/[id]/escalate
 *
 * Escalates a failed or refunded off-ramp payout to support (Issue #2026).
 * Body: { note?: string }
 */

import { type NextRequest, NextResponse } from 'next/server';
import {
  escalateFarmerPayout,
  getFarmerPayoutById,
  getFarmerPayoutTracker,
} from '@/lib/farmers/paymentProcessing';

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    if (!getFarmerPayoutById(id)) {
      return NextResponse.json(
        { success: false, error: `Payout record with ID '${id}' not found` },
        { status: 404 }
      );
    }

    let note: string | undefined;
    try {
      const body = (await request.json()) as { note?: string };
      note = typeof body?.note === 'string' ? body.note : undefined;
    } catch {
      note = undefined;
    }

    const payout = escalateFarmerPayout(id, note);
    const result = getFarmerPayoutTracker(id);

    return NextResponse.json({
      success: true,
      message: 'Escalated to support',
      payout,
      tracker: result?.tracker,
    });
  } catch (error: any) {
    const message = error?.message || 'Failed to escalate payout';
    const status = message.includes('Only failed') || message.includes('cannot be escalated') ? 409 : 400;
    return NextResponse.json({ success: false, error: message }, { status });
  }
}
