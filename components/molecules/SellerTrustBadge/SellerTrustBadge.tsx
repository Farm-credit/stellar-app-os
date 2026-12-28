'use client';

import { useId, useRef, useState } from 'react';
import { CheckCircle2, Clock, ShieldAlert, ShieldCheck, XCircle } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { SellerTrustScore, SellerTrustTier } from '@/lib/marketplace/seller-trust-score';
import { useSellerTrustScore } from '@/lib/hooks/useSellerTrustScore';

export interface SellerTrustBadgeProps {
  /** Seller public key or identifier used to fetch live trust metrics when trustScore is not provided */
  sellerId?: string;
  /** Seller display name for accessible ARIA labels */
  sellerName?: string;
  /** Pre-computed or server-loaded trust score (skips client fetch when provided) */
  trustScore?: SellerTrustScore | null;
  /** Optional additional class names for the root wrapper */
  className?: string;
}

const TIER_STYLES: Record<SellerTrustTier, string> = {
  platinum:
    'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
  gold: 'border-stellar-green/40 bg-stellar-green/10 text-stellar-green',
  silver: 'border-stellar-blue/40 bg-stellar-blue/10 text-stellar-blue',
  standard: 'border-border bg-muted/60 text-muted-foreground',
};

const TIER_LABELS: Record<SellerTrustTier, string> = {
  platinum: 'Platinum Trust',
  gold: 'Gold Trust',
  silver: 'Silver Trust',
  standard: 'Standard',
};

/**
 * Verified Project Seller Trust Score & Verification Badge Component
 *
 * Displays a distinct verified seller badge and computed trust score (derived from
 * survival rate, audit turnaround, and dispute history) with an accessible,
 * keyboard-focusable tooltip breakdown.
 */
export function SellerTrustBadge({
  sellerId,
  sellerName,
  trustScore: initialTrustScore,
  className,
}: SellerTrustBadgeProps) {
  const { trustScore } = useSellerTrustScore(sellerId, initialTrustScore);
  const [isOpen, setIsOpen] = useState(false);
  const tooltipId = useId();
  const containerRef = useRef<HTMLDivElement>(null);

  if (!trustScore) {
    return null;
  }

  const subject = sellerName ? `${sellerName}: ` : '';
  const statusText = trustScore.isVerified ? 'Verified Seller' : 'Unverified Seller';
  const survivalSummary =
    trustScore.survivalRatePercent !== null
      ? `Survival rate ${trustScore.survivalRatePercent}%`
      : 'Survival rate unavailable';
  const turnaroundSummary =
    trustScore.averageAuditTurnaroundHours !== null
      ? `Average audit turnaround ${trustScore.averageAuditTurnaroundHours} hours`
      : 'No completed audits yet';
  const disputeSummary =
    trustScore.totalDisputes === 0
      ? 'No disputes'
      : `${trustScore.openDisputes} open of ${trustScore.totalDisputes} disputes`;

  const ariaLabel = `${subject}${statusText}, Trust Score ${trustScore.trustScore} out of 100. ${survivalSummary}. ${turnaroundSummary}. ${disputeSummary}. Activate to view verification breakdown.`;

  const handleBlur = (event: React.FocusEvent<HTMLDivElement>) => {
    if (!containerRef.current?.contains(event.relatedTarget as Node | null)) {
      setIsOpen(false);
    }
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === 'Escape') {
      event.stopPropagation();
      setIsOpen(false);
    }
  };

  return (
    <div
      ref={containerRef}
      className={cn('relative inline-flex items-center', className)}
      onMouseEnter={() => setIsOpen(true)}
      onMouseLeave={() => setIsOpen(false)}
      onBlur={handleBlur}
    >
      <button
        type="button"
        aria-label={ariaLabel}
        aria-expanded={isOpen}
        aria-describedby={isOpen ? tooltipId : undefined}
        onFocus={() => setIsOpen(true)}
        onClick={() => setIsOpen((prev) => !prev)}
        onKeyDown={handleKeyDown}
        className={cn(
          'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold transition-colors',
          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1',
          trustScore.isVerified
            ? TIER_STYLES[trustScore.tier]
            : 'border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300'
        )}
      >
        {trustScore.isVerified ? (
          <ShieldCheck className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        ) : (
          <ShieldAlert className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        )}
        <span>{statusText}</span>
        <span
          className="rounded-full bg-background/80 px-1.5 py-0.2 font-bold tabular-nums"
          data-testid="seller-trust-score-value"
        >
          {trustScore.trustScore}/100
        </span>
      </button>

      {isOpen && (
        <div
          id={tooltipId}
          role="tooltip"
          className={cn(
            'absolute left-0 top-full z-50 mt-2 w-72 rounded-xl border border-border bg-popover p-3.5 text-popover-foreground shadow-lg',
            'text-left text-xs'
          )}
        >
          <div className="mb-2.5 flex items-center justify-between border-b border-border pb-2">
            <div>
              <p className="font-semibold text-foreground">{statusText}</p>
              <p className="text-[11px] text-muted-foreground">
                {TIER_LABELS[trustScore.tier]} · {trustScore.approvedAudits}/{trustScore.totalAudits}{' '}
                audits approved
              </p>
            </div>
            <span className="text-sm font-bold tabular-nums text-stellar-blue">
              {trustScore.trustScore}/100
            </span>
          </div>

          <ul className="space-y-2" aria-label="Verification criteria breakdown">
            {trustScore.criteria.map((criterion) => (
              <li key={criterion.key} className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-muted-foreground">
                  {criterion.passed ? (
                    <CheckCircle2
                      className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400"
                      aria-hidden="true"
                    />
                  ) : criterion.score >= 50 ? (
                    <Clock
                      className="h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400"
                      aria-hidden="true"
                    />
                  ) : (
                    <XCircle
                      className="h-3.5 w-3.5 shrink-0 text-destructive"
                      aria-hidden="true"
                    />
                  )}
                  <span>{criterion.label}</span>
                </span>
                <span className="font-medium tabular-nums text-foreground">
                  {criterion.valueLabel}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

export default SellerTrustBadge;
