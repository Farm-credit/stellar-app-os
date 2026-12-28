import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { StreakBonusPanel } from '../StreakBonusPanel';
import type { StreakBonusSummary } from '@/lib/rewards/streak-bonus';

const ADDRESS = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';

function makeSummary(overrides: Partial<StreakBonusSummary> = {}): StreakBonusSummary {
  const base: StreakBonusSummary = {
    farmerAddress: ADDRESS,
    activeStreak: 5,
    longestStreak: 5,
    streakUnit: 'months',
    verifiedMonths: ['2026-07', '2026-08', '2026-09', '2026-10', '2026-11'],
    currentTier: { months: 3, label: 'Seedling Streak', rewardXlm: 5, rewardCarbon: 10 },
    nextBonusTier: { months: 6, label: 'Sapling Streak', rewardXlm: 15, rewardCarbon: 30 },
    epoch: { id: '2026-Q4', period: 20264, year: 2026, quarter: 4, label: 'Q4 2026', status: 'open' },
    claimable: {
      eligible: true,
      reasonCode: 'ELIGIBLE',
      reason: 'Eligible to claim 5 XLM + 10 CARBON for Q4 2026.',
      amountXlm: 5,
      amountCarbon: 10,
      poolBalanceXlm: 2500,
      poolBalanceCarbon: 10000,
      alreadyClaimed: false,
      claimedAt: null,
      claimTxHash: null,
      claimedAmount: null,
    },
    recentClaims: [],
    canClaim: true,
  };
  return {
    ...base,
    ...overrides,
    claimable: { ...base.claimable, ...(overrides.claimable ?? {}) },
  };
}

function mockFetch(summary: StreakBonusSummary) {
  return vi.spyOn(global, 'fetch').mockImplementation(async (input, init) => {
    const url = String(input);
    if (url.endsWith('/claim') && init?.method === 'POST') {
      const claimed = makeSummary({
        canClaim: false,
        claimable: {
          ...summary.claimable,
          eligible: false,
          reasonCode: 'ALREADY_CLAIMED',
          reason: 'Bonus rewards for Q4 2026 were already claimed.',
          amountXlm: 0,
          amountCarbon: 0,
          alreadyClaimed: true,
          claimedAt: '2026-12-17T10:00:00.000Z',
          claimTxHash: 'a'.repeat(64),
          claimedAmount: { xlm: 5, carbon: 10 },
        },
        recentClaims: [
          {
            id: 'sbc_1',
            stellarAddress: ADDRESS,
            epoch: '2026-Q4',
            period: 20264,
            tierMonths: 3,
            rewardXlm: 5,
            rewardCarbon: 10,
            txHash: 'a'.repeat(64),
            contractId: null,
            contractMethod: 'claim',
            settlementMode: 'local',
            claimedAt: '2026-12-17T10:00:00.000Z',
          },
        ],
      });
      return new Response(
        JSON.stringify({
          success: true,
          message: 'Claimed 5 XLM + 10 CARBON for Q4 2026',
          claim: claimed.recentClaims[0],
          summary: claimed,
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }
    return new Response(JSON.stringify({ success: true, summary }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  });
}

describe('StreakBonusPanel', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders streak, next tier, claimable balance and claims in one click', async () => {
    mockFetch(makeSummary());
    render(<StreakBonusPanel farmerAddress={ADDRESS} />);

    expect(await screen.findByText(/Active streak/i)).toBeInTheDocument();
    expect(screen.getByText(/6 months · 15 XLM \+ 30 CARBON/)).toBeInTheDocument();
    expect(screen.getByText('5 XLM + 10 CARBON')).toBeInTheDocument();

    const button = screen.getByTestId('claim-bonus-button');
    expect(button).not.toBeDisabled();
    fireEvent.click(button);

    await waitFor(() => {
      expect(screen.getByTestId('claim-bonus-button')).toBeDisabled();
    });
    expect(screen.getByTestId('claim-bonus-button')).toHaveTextContent(
      'Already claimed for Q4 2026'
    );
    expect(screen.getByText('0 XLM + 0 CARBON')).toBeInTheDocument();
  });

  it('disables the claim button with clear status text when ineligible', async () => {
    mockFetch(
      makeSummary({
        activeStreak: 1,
        currentTier: null,
        nextBonusTier: { months: 3, label: 'Seedling Streak', rewardXlm: 5, rewardCarbon: 10 },
        canClaim: false,
        claimable: {
          eligible: false,
          reasonCode: 'STREAK_TOO_SHORT',
          reason: 'Complete 2 more consecutive verified months to reach the 3-month bonus tier.',
          amountXlm: 0,
          amountCarbon: 0,
        },
      })
    );
    render(<StreakBonusPanel farmerAddress={ADDRESS} />);

    const button = await screen.findByTestId('claim-bonus-button');
    expect(button).toBeDisabled();
    expect(button).toHaveTextContent('Complete 3-month streak to claim');
    expect(screen.getByTestId('claim-status-text')).toHaveTextContent(
      'Complete 2 more consecutive verified months'
    );
  });

  it('disables claims for an already-claimed epoch and explains why', async () => {
    mockFetch(
      makeSummary({
        canClaim: false,
        claimable: {
          eligible: false,
          reasonCode: 'ALREADY_CLAIMED',
          reason: 'Bonus rewards for Q4 2026 were already claimed on 12/17/2026.',
          amountXlm: 0,
          amountCarbon: 0,
          alreadyClaimed: true,
          claimedAt: '2026-12-17T10:00:00.000Z',
          claimTxHash: 'b'.repeat(64),
          claimedAmount: { xlm: 5, carbon: 10 },
        },
      })
    );
    render(<StreakBonusPanel farmerAddress={ADDRESS} />);

    const button = await screen.findByTestId('claim-bonus-button');
    expect(button).toBeDisabled();
    expect(button).toHaveTextContent('Already claimed for Q4 2026');
    expect(screen.getByTestId('claim-status-text')).toHaveTextContent(
      'Bonus rewards for Q4 2026 were already claimed'
    );
  });
});
