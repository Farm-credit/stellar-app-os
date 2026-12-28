import { NextResponse } from 'next/server';
import {
  STELLAR_ADDRESS_PATTERN,
  StreakBonusError,
  claimStreakBonus,
} from '@/lib/rewards/streak-bonus';

export const runtime = 'nodejs';

export async function POST(
  _request: Request,
  { params }: { params: Promise<{ farmerAddress: string }> }
) {
  try {
    const { farmerAddress } = await params;
    const address = farmerAddress?.trim();
    if (!address || !STELLAR_ADDRESS_PATTERN.test(address)) {
      return NextResponse.json(
        { success: false, error: 'Invalid Stellar farmer address' },
        { status: 400 }
      );
    }

    const { summary, claim } = await claimStreakBonus(address);
    return NextResponse.json({
      success: true,
      message: `Claimed ${claim.rewardXlm} XLM + ${claim.rewardCarbon} CARBON for ${summary.epoch.label}`,
      claim,
      summary,
    });
  } catch (error) {
    if (error instanceof StreakBonusError) {
      return NextResponse.json(
        { success: false, error: error.message, code: error.code, status: error.status },
        { status: error.status }
      );
    }
    return NextResponse.json(
      { success: false, error: error instanceof Error ? error.message : 'Failed to claim bonus' },
      { status: 500 }
    );
  }
}
