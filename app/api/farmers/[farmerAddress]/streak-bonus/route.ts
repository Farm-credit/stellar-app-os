import { NextResponse } from 'next/server';
import {
  STELLAR_ADDRESS_PATTERN,
  StreakBonusError,
  getStreakBonusSummary,
} from '@/lib/rewards/streak-bonus';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ farmerAddress: string }> }
) {
  try {
    const { farmerAddress } = await params;
    const address = farmerAddress?.trim();
    if (!address || !STELLAR_ADDRESS_PATTERN.test(address)) {
      return NextResponse.json(
        { error: 'Invalid Stellar farmer address' },
        { status: 400 }
      );
    }

    const summary = await getStreakBonusSummary(address);
    return NextResponse.json(
      { success: true, summary },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (error) {
    if (error instanceof StreakBonusError) {
      return NextResponse.json(
        { success: false, error: error.message, code: error.code },
        { status: error.status }
      );
    }
    return NextResponse.json(
      { success: false, error: error instanceof Error ? error.message : 'Failed to load streak bonus' },
      { status: 500 }
    );
  }
}
