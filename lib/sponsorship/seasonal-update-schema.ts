/**
 * Seasonal tree update emails (#1628): shared cadence metadata, preference
 * types and validation.
 *
 * Safe to import from client components (no server-only dependencies).
 */
import { z } from 'zod';

export const SEASONAL_UPDATE_FREQUENCIES = ['quarterly', 'semiannual', 'annual', 'off'] as const;

export type SeasonalUpdateFrequency = (typeof SEASONAL_UPDATE_FREQUENCIES)[number];

/** Months between seasonal updates; `null` means the sponsor opted out. */
export const SEASONAL_UPDATE_INTERVAL_MONTHS: Record<SeasonalUpdateFrequency, number | null> = {
  quarterly: 3,
  semiannual: 6,
  annual: 12,
  off: null,
};

export const DEFAULT_SEASONAL_UPDATE_FREQUENCY: SeasonalUpdateFrequency = 'quarterly';

export const SEASONAL_UPDATE_FREQUENCY_META: Record<
  SeasonalUpdateFrequency,
  { label: string; description: string }
> = {
  quarterly: {
    label: 'Every 3 months',
    description: 'One update each season with the latest photo, growth stage and health status.',
  },
  semiannual: {
    label: 'Every 6 months',
    description: 'Two tree updates a year.',
  },
  annual: {
    label: 'Once a year',
    description: 'A single update a year, alongside your annual impact summary.',
  },
  off: {
    label: 'Opted out',
    description: 'Stop seasonal tree update emails. Other notifications are unaffected.',
  },
};

export interface SeasonalUpdatePreference {
  sponsorEmail: string;
  frequency: SeasonalUpdateFrequency;
  /** ISO-8601 timestamp of the last change. */
  updatedAt: string;
}

export const seasonalUpdatePreferenceSchema = z
  .object({ frequency: z.enum(SEASONAL_UPDATE_FREQUENCIES) })
  .strict();

export type SeasonalUpdatePreferenceInput = z.infer<typeof seasonalUpdatePreferenceSchema>;

export function isSeasonalUpdateFrequency(value: unknown): value is SeasonalUpdateFrequency {
  return SEASONAL_UPDATE_FREQUENCIES.includes(value as SeasonalUpdateFrequency);
}

/** Default preference for a sponsor who has never changed their cadence. */
export function defaultSeasonalUpdatePreference(
  sponsorEmail: string,
  updatedAt = '1970-01-01T00:00:00.000Z'
): SeasonalUpdatePreference {
  return {
    sponsorEmail: sponsorEmail.trim().toLowerCase(),
    frequency: DEFAULT_SEASONAL_UPDATE_FREQUENCY,
    updatedAt,
  };
}

const MONTH_LABELS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

/**
 * Human-readable label for the period an update covers, e.g.
 * `Q4 2026 (Oct - Dec)`, `H2 2026 (Jul - Dec)` or `2026`.
 */
export function seasonalUpdatePeriodLabel(frequency: SeasonalUpdateFrequency, now: Date): string {
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth();

  if (frequency === 'annual' || frequency === 'off') return String(year);

  if (frequency === 'semiannual') {
    const start = month < 6 ? 0 : 6;
    const half = start === 0 ? 1 : 2;
    return `H${half} ${year} (${MONTH_LABELS[start]} - ${MONTH_LABELS[start + 5]})`;
  }

  const quarter = Math.floor(month / 3) + 1;
  const start = (quarter - 1) * 3;
  return `Q${quarter} ${year} (${MONTH_LABELS[start]} - ${MONTH_LABELS[start + 2]})`;
}
