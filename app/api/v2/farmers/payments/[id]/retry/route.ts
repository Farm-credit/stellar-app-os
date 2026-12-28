/**
 * POST /api/v2/farmers/payments/[id]/retry
 *
 * Retries a failed off-ramp payout (Issue #2026).
 */

import { type NextRequest, NextResponse } from 'next/server';
import {
  getFarmerPayoutById,
  getFarmerPayoutTracker,
  retryFarmerPayout,
} from '@/lib/farmers/paymentProcessing';

export async function POST(
  _request: NextRequest,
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

    const payout = retryFarmerPayout(id);
    const result = getFarmerPayoutTracker(id);

    return NextResponse.json({
      success: true,
      message: 'Retry submitted',
      payout,
      tracker: result?.tracker,
    });
  } catch (error: any) {
    const message = error?.message || 'Failed to retry payout';
    const status = message.includes('Only failed') ? 409 : 400;
    return NextResponse.json({ success: false, error: message }, { status });
  }
}
