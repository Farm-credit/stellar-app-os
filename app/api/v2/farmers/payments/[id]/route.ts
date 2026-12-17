import { type NextRequest, NextResponse } from 'next/server';
import {
  getFarmerPayoutTracker,
  getPayoutSupportActions,
} from '@/lib/farmers/paymentProcessing';

export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const result = getFarmerPayoutTracker(id);

    if (!result) {
      return NextResponse.json(
        { success: false, error: `Payout record with ID '${id}' not found` },
        { status: 404 }
      );
    }

    return NextResponse.json({
      success: true,
      payout: result.payout,
      tracker: result.tracker,
      actions: getPayoutSupportActions(id),
    });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error.message || 'Failed to fetch payout record' },
      { status: 500 }
    );
  }
}
