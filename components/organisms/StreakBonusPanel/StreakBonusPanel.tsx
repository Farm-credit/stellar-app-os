'use client';

import { useCallback, useEffect, useState } from 'react';
import { Award, CheckCircle2, Flame, Gift, Loader2, RefreshCw, Trophy } from 'lucide-react';
import { Button } from '@/components/atoms/Button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/molecules/Card';
import { Text } from '@/components/atoms/Text';
import {
  getClaimButtonState,
  type StreakBonusClaim,
  type StreakBonusSummary,
} from '@/lib/rewards/streak-bonus';

export interface StreakBonusPanelProps {
  farmerAddress?: string;
}

interface StreakBonusResponse {
  success: boolean;
  summary?: StreakBonusSummary;
  error?: string;
}

interface ClaimResponse extends StreakBonusResponse {
  claim?: StreakBonusClaim;
  message?: string;
}

export function StreakBonusPanel({ farmerAddress }: StreakBonusPanelProps) {
  const [summary, setSummary] = useState<StreakBonusSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [claiming, setClaiming] = useState(false);
  const [claimMessage, setClaimMessage] = useState<string | null>(null);

  const loadSummary = useCallback(async () => {
    if (!farmerAddress) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/farmers/${encodeURIComponent(farmerAddress)}/streak-bonus`,
        { cache: 'no-store' }
      );
      const data = (await res.json()) as StreakBonusResponse;
      if (!res.ok || !data.success || !data.summary) {
        throw new Error(data.error ?? 'Unable to load streak bonus');
      }
      setSummary(data.summary);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load streak bonus');
    } finally {
      setLoading(false);
    }
  }, [farmerAddress]);

  useEffect(() => {
    void loadSummary();
  }, [loadSummary]);

  const handleClaim = async () => {
    if (!farmerAddress || !summary?.canClaim) return;
    setClaiming(true);
    setError(null);
    setClaimMessage(null);
    try {
      const res = await fetch(
        `/api/farmers/${encodeURIComponent(farmerAddress)}/streak-bonus/claim`,
        { method: 'POST' }
      );
      const data = (await res.json()) as ClaimResponse;
      if (!res.ok || !data.success || !data.summary) {
        throw new Error(data.error ?? 'Failed to claim bonus');
      }
      setSummary(data.summary);
      const txSuffix = data.claim?.txHash ? ` · tx ${data.claim.txHash.slice(0, 12)}…` : '';
      setClaimMessage(`${data.message ?? 'Bonus claimed'}${txSuffix}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to claim bonus');
    } finally {
      setClaiming(false);
    }
  };

  if (loading) {
    return (
      <Card className="rounded-3xl border-none shadow-sm">
        <CardContent className="flex items-center gap-2 p-6 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading streak bonus…
        </CardContent>
      </Card>
    );
  }

  if (error && !summary) {
    return (
      <Card className="rounded-3xl border-none shadow-sm">
        <CardContent className="flex flex-wrap items-center justify-between gap-3 p-6">
          <Text className="text-sm text-destructive">{error}</Text>
          <Button type="button" variant="outline" size="sm" onClick={() => void loadSummary()}>
            <RefreshCw className="mr-1.5 h-3.5 w-3.5" /> Retry
          </Button>
        </CardContent>
      </Card>
    );
  }

  if (!summary) return null;

  const buttonState = getClaimButtonState(summary);
  const nextTier = summary.nextBonusTier;
  const progressPercent = nextTier
    ? Math.min(100, Math.round((summary.activeStreak / nextTier.months) * 100))
    : 100;
  const claimable = summary.claimable;

  return (
    <Card className="rounded-3xl border-none shadow-sm" data-testid="streak-bonus-panel">
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
        <CardTitle className="flex items-center gap-2 text-base">
          <Flame className="h-4 w-4 text-amber-500" />
          Streak Bonus &amp; Reward Pool
        </CardTitle>
        <span className="rounded-full border border-border px-3 py-1 text-xs font-medium text-muted-foreground">
          Epoch {summary.epoch.label}
        </span>
      </CardHeader>
      <CardContent className="space-y-5 p-6 pt-0">
        <div className="grid gap-4 sm:grid-cols-3">
          <div className="rounded-2xl border border-border p-4">
            <p className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-muted-foreground">
              <Flame className="h-3.5 w-3.5 text-amber-500" /> Active streak
            </p>
            <p className="mt-1 text-2xl font-bold" data-testid="active-streak-count">
              {summary.activeStreak}{' '}
              <span className="text-sm font-normal text-muted-foreground">
                verified month{summary.activeStreak === 1 ? '' : 's'}
              </span>
            </p>
            <p className="text-xs text-muted-foreground">
              Longest streak: {summary.longestStreak} months
            </p>
          </div>

          <div className="rounded-2xl border border-border p-4">
            <p className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-muted-foreground">
              <Trophy className="h-3.5 w-3.5 text-stellar-blue" /> Next bonus tier
            </p>
            {nextTier ? (
              <>
                <p className="mt-1 font-semibold" data-testid="next-bonus-tier">
                  {nextTier.months} months · {nextTier.rewardXlm} XLM +{' '}
                  {nextTier.rewardCarbon} CARBON
                </p>
                <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-muted">
                  <div
                    className="h-full rounded-full bg-stellar-blue"
                    style={{ width: `${progressPercent}%` }}
                  />
                </div>
                <p className="mt-1 text-xs text-muted-foreground">
                  {nextTier.months - summary.activeStreak} more consecutive month
                  {nextTier.months - summary.activeStreak === 1 ? '' : 's'} to{' '}
                  {nextTier.label}
                </p>
              </>
            ) : (
              <p className="mt-1 font-semibold">Maximum tier reached 🎉</p>
            )}
          </div>

          <div className="rounded-2xl border border-border p-4">
            <p className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-muted-foreground">
              <Gift className="h-3.5 w-3.5 text-stellar-green" /> Claimable balance
            </p>
            <p className="mt-1 text-2xl font-bold text-stellar-green" data-testid="claimable-balance">
              {claimable.amountXlm} XLM + {claimable.amountCarbon} CARBON
            </p>
            <p className="text-xs text-muted-foreground" data-testid="pool-balance">
              Pool balance: {claimable.poolBalanceXlm.toLocaleString()} XLM ·{' '}
              {claimable.poolBalanceCarbon.toLocaleString()} CARBON
            </p>
            {claimable.farmerQuarter != null && (
              <p className="text-xs text-muted-foreground">
                Farmer bonus pool Q{claimable.farmerQuarter}:{' '}
                {(claimable.farmerPoolBalanceXlm ?? 0).toLocaleString()} XLM
              </p>
            )}
          </div>
        </div>

        <div className="flex flex-col gap-3 rounded-2xl border border-border bg-muted/40 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1">
            <p className="flex items-center gap-1.5 text-sm font-medium">
              {summary.currentTier ? (
                <>
                  <Award className="h-4 w-4 text-stellar-green" />
                  {summary.currentTier.label} unlocked
                </>
              ) : (
                'Keep your verified check-ins consecutive to unlock bonuses'
              )}
            </p>
            <p className="text-sm text-muted-foreground" data-testid="claim-status-text">
              {claimable.reason}
            </p>
            {claimable.alreadyClaimed && claimable.claimTxHash && (
              <p className="break-all font-mono text-xs text-muted-foreground">
                Claimed {claimable.claimedAt ? new Date(claimable.claimedAt).toLocaleString() : ''} ·
                tx {claimable.claimTxHash}
              </p>
            )}
            {claimMessage && (
              <p role="status" className="flex items-center gap-1.5 text-sm text-stellar-green">
                <CheckCircle2 className="h-4 w-4" /> {claimMessage}
              </p>
            )}
            {error && summary && <p className="text-sm text-destructive">{error}</p>}
          </div>

          <Button
            type="button"
            stellar={summary.canClaim ? 'success' : undefined}
            variant={summary.canClaim ? undefined : 'outline'}
            disabled={buttonState.disabled || claiming}
            onClick={() => void handleClaim()}
            data-testid="claim-bonus-button"
          >
            {claiming ? (
              <>
                <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> Claiming…
              </>
            ) : (
              buttonState.label
            )}
          </Button>
        </div>

        {summary.recentClaims.length > 0 && (
          <div>
            <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Recent claims
            </p>
            <ul className="space-y-1 text-sm">
              {summary.recentClaims.slice(0, 3).map((claim) => (
                <li key={claim.id} className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{claim.epoch}</span>
                  <span className="text-muted-foreground">
                    {claim.rewardXlm} XLM + {claim.rewardCarbon} CARBON
                  </span>
                  <span className="font-mono text-xs text-muted-foreground">
                    {claim.txHash.slice(0, 12)}…
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

export default StreakBonusPanel;
