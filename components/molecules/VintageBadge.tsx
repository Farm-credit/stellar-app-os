'use client';

import { Badge } from '@/components/atoms/Badge';
import { Text } from '@/components/atoms/Text';
import { getVintageAssessment, type EsgEligibilityStatus } from '@/lib/utils/vintageEligibility';
import { cn } from '@/lib/utils';

interface VintageBadgeProps {
  vintageYear: number;
  referenceYear?: number;
  className?: string;
}

function getStatusBadgeClass(status: EsgEligibilityStatus): string {
  switch (status) {
    case 'eligible':
      return 'border-transparent bg-stellar-green/15 text-stellar-green';
    case 'caution':
      return 'border-amber-500/30 bg-amber-500/15 text-amber-700 dark:text-amber-400';
    case 'ineligible':
      return 'border-destructive/30 bg-destructive/15 text-destructive';
  }
}

/**
 * Displays a carbon credit batch's issuance vintage year, remaining validity
 * window, and ESG eligibility indicator (CORSIA / SBTi).
 */
export function VintageBadge({ vintageYear, referenceYear, className }: VintageBadgeProps) {
  const assessment = getVintageAssessment(vintageYear, referenceYear);

  return (
    <div
      className={cn('flex flex-wrap items-center gap-1.5', className)}
      aria-label={`Vintage ${assessment.vintageYear}, ${assessment.remainingValidityLabel}, ${assessment.badgeLabel}`}
    >
      <Badge variant="secondary" className="font-mono text-[11px]">
        Vintage {assessment.vintageYear}
      </Badge>
      <Badge variant="outline" className="text-[11px]">
        {assessment.remainingValidityLabel}
      </Badge>
      <Badge
        variant="outline"
        className={cn('text-[11px]', getStatusBadgeClass(assessment.esgStatus))}
        title={assessment.complianceNote}
      >
        {assessment.badgeLabel}
      </Badge>
    </div>
  );
}

interface VintageComplianceNoticeProps {
  vintageYear: number;
  referenceYear?: number;
  className?: string;
}

/**
 * Displays an ESG compliance notice during credit retirement checkout,
 * highlighting CORSIA / SBTi eligibility and warnings for older vintages.
 */
export function VintageComplianceNotice({
  vintageYear,
  referenceYear,
  className,
}: VintageComplianceNoticeProps) {
  const assessment = getVintageAssessment(vintageYear, referenceYear);

  const containerStyle =
    assessment.esgStatus === 'ineligible'
      ? 'border-destructive/40 bg-destructive/10 text-destructive'
      : assessment.esgStatus === 'caution'
        ? 'border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300'
        : 'border-stellar-green/30 bg-stellar-green/10 text-foreground';

  return (
    <div
      role={assessment.esgStatus === 'eligible' ? 'status' : 'alert'}
      className={cn('rounded-lg border p-4 space-y-2', containerStyle, className)}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Text variant="small" as="p" className="font-semibold">
          {assessment.esgStatus === 'ineligible'
            ? 'ESG Compliance Warning — Older Vintage'
            : assessment.esgStatus === 'caution'
              ? 'ESG Compliance Note — Aging Vintage'
              : 'ESG Eligibility Verified'}
        </Text>
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge variant="secondary" className="font-mono text-[11px]">
            Vintage {assessment.vintageYear}
          </Badge>
          <Badge variant="outline" className="text-[11px]">
            {assessment.remainingValidityLabel}
          </Badge>
        </div>
      </div>

      <Text variant="small" as="p" className="text-xs leading-relaxed">
        {assessment.complianceNote}
      </Text>

      <div className="flex flex-wrap gap-3 pt-1 text-xs">
        <span>
          CORSIA: <strong>{assessment.corsiaEligible ? 'Eligible' : 'Ineligible'}</strong>
        </span>
        <span>
          SBTi: <strong>{assessment.sbtiEligible ? 'Eligible' : 'Exceeds 3-yr guideline'}</strong>
        </span>
        <span>
          Validity window: <strong>Through {assessment.validityExpiryYear}</strong>
        </span>
      </div>
    </div>
  );
}
