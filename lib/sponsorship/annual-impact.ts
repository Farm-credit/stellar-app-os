/**
 * Annual sponsor impact summary — Issue #1712
 *
 * On December 20 each year, every sponsor receives a year-in-review email
 * summarising trees funded, CO₂ absorbed, species diversity and milestones
 * reached during the calendar year, with a personalised shareable impact
 * image.
 *
 * Sponsor↔tree attribution reuses the anniversary reminder records
 * (see ./anniversary.ts), so both emails describe the same portfolio.
 */

import { sendAnnualImpactSummaryEmail } from '@/lib/email/sendgrid';
import { buildMonthlyGrowthSeries } from '@/lib/tree-growth/model';
import { buildTreeGrowthTimeline } from '@/lib/tree-growth/timeline';
import type { Tree, TreeSpecies } from '@/lib/types/tree';
import { buildSponsorshipRecords, type SponsorshipRecord } from './anniversary';
import {
  buildAnnualImpactEmailContent,
  type AnnualImpactEmailContent,
} from './annual-impact-email';
import { buildAnnualImpactImageUrl } from './annual-impact-image';

/** Summaries go out on December 20 (UTC). Month is zero-based. */
export const ANNUAL_SUMMARY_MONTH = 11;
export const ANNUAL_SUMMARY_DAY = 20;

/** Lifetime CO₂ thresholds celebrated when crossed during the year, kg. */
export const CO2_MILESTONES_KG = [100, 250, 500, 1000, 2500, 5000, 10000] as const;

export interface SpeciesCount {
  species: TreeSpecies;
  count: number;
}

export interface YearMilestone {
  /** Tree the milestone belongs to; absent for portfolio-wide milestones. */
  treeId?: string;
  label: string;
  description: string;
  /** ISO-8601 date the milestone was reached. */
  occurredAt: string;
}

export interface SponsorYearImpact {
  sponsorEmail: string;
  sponsorName: string;
  year: number;
  /** Trees in the portfolio by the end of the reporting period. */
  totalTrees: number;
  /** Trees whose planting date falls in the reporting year. */
  treesFundedThisYear: number;
  /** CO₂ absorbed by the whole portfolio during the year, kg. */
  co2AbsorbedKg: number;
  /** CO₂ absorbed since the first planting, through the period end, kg. */
  lifetimeCo2Kg: number;
  /** Distinct species in the portfolio, most common first. */
  species: SpeciesCount[];
  /** Milestones reached during the year, oldest first. */
  milestones: YearMilestone[];
}

export interface AnnualSummarySendSummary {
  /** Whether `now` was the annual send day. */
  sendDay: boolean;
  /** Sponsors with an active portfolio this year. */
  eligible: number;
  /** Emails accepted by the mail provider. */
  sent: number;
  /** Sponsors already emailed for this year. */
  skipped: number;
}

const SITE_URL = () => process.env.NEXT_PUBLIC_APP_URL ?? 'https://farmcredit.app';

/** Is `now` the annual summary send day (December 20, UTC)? */
export function isAnnualSummaryDay(now: Date): boolean {
  return now.getUTCMonth() === ANNUAL_SUMMARY_MONTH && now.getUTCDate() === ANNUAL_SUMMARY_DAY;
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

/** Cumulative CO₂ (kg) of a tree at the last monthly point on or before `atMs`. */
function cumulativeCo2At(tree: Tree, plantedAtMs: number, atMs: number): number {
  if (atMs <= plantedAtMs) return 0;
  const series = buildMonthlyGrowthSeries(tree.species, plantedAtMs, tree.id, atMs);
  return series.length ? series[series.length - 1].cumulativeCo2Kg : 0;
}

/**
 * Year-in-review stats for one sponsor. The reporting period runs from
 * January 1 of `year` up to `now` (or December 31 when `now` is later).
 */
export function computeSponsorYearImpact(
  sponsor: { email: string; name: string },
  trees: Tree[],
  year: number,
  now: Date
): SponsorYearImpact {
  const yearStartMs = Date.UTC(year, 0, 1);
  const yearEndMs = Date.UTC(year + 1, 0, 1) - 1;
  const periodEndMs = Math.min(yearEndMs, now.getTime());

  let treesFundedThisYear = 0;
  let co2AbsorbedKg = 0;
  let lifetimeCo2Kg = 0;
  let lifetimeAtYearStartKg = 0;
  const speciesCounts = new Map<TreeSpecies, number>();
  const milestones: YearMilestone[] = [];
  const seenTrees = new Set<string>();

  for (const tree of trees) {
    if (seenTrees.has(tree.id)) continue;
    if (!tree.plantedAt || tree.status === 'failed') continue;
    const plantedAtMs = new Date(tree.plantedAt).getTime();
    if (!Number.isFinite(plantedAtMs) || plantedAtMs > periodEndMs) continue;
    seenTrees.add(tree.id);

    if (plantedAtMs >= yearStartMs) treesFundedThisYear += 1;
    speciesCounts.set(tree.species, (speciesCounts.get(tree.species) ?? 0) + 1);

    const atStart = cumulativeCo2At(tree, plantedAtMs, yearStartMs);
    const atEnd = cumulativeCo2At(tree, plantedAtMs, periodEndMs);
    co2AbsorbedKg += Math.max(0, atEnd - atStart);
    lifetimeCo2Kg += atEnd;
    lifetimeAtYearStartKg += atStart;

    const timeline = buildTreeGrowthTimeline(tree, periodEndMs);
    for (const milestone of timeline.milestones) {
      // "Verified" is stamped on the latest photo rather than a real event
      // date, so it would reappear every year; skip it.
      if (milestone.type === 'verified' || milestone.type === 'awaiting-planting') continue;
      const occurredMs = new Date(milestone.occurredAt).getTime();
      if (occurredMs < yearStartMs || occurredMs > periodEndMs) continue;
      milestones.push({
        treeId: tree.treeId,
        label: milestone.label,
        description: milestone.description,
        occurredAt: milestone.occurredAt,
      });
    }
  }

  for (const threshold of CO2_MILESTONES_KG) {
    if (lifetimeAtYearStartKg < threshold && lifetimeCo2Kg >= threshold) {
      milestones.push({
        label: `${threshold.toLocaleString('en-US')} kg CO₂ absorbed`,
        description: `Your trees passed ${threshold.toLocaleString('en-US')} kg of lifetime CO₂ absorption.`,
        occurredAt: new Date(periodEndMs).toISOString(),
      });
    }
  }

  milestones.sort((a, b) => a.occurredAt.localeCompare(b.occurredAt));

  const species = [...speciesCounts.entries()]
    .map(([name, count]) => ({ species: name, count }))
    .sort((a, b) => b.count - a.count || a.species.localeCompare(b.species));

  return {
    sponsorEmail: sponsor.email,
    sponsorName: sponsor.name,
    year,
    totalTrees: seenTrees.size,
    treesFundedThisYear,
    co2AbsorbedKg: round1(co2AbsorbedKg),
    lifetimeCo2Kg: round1(lifetimeCo2Kg),
    species,
    milestones,
  };
}

/** Group sponsorship records by sponsor email. */
export function groupRecordsBySponsor(
  records: SponsorshipRecord[]
): Map<string, { name: string; trees: Tree[] }> {
  const grouped = new Map<string, { name: string; trees: Tree[] }>();
  for (const record of records) {
    const entry = grouped.get(record.sponsorEmail) ?? { name: record.sponsorName, trees: [] };
    entry.trees.push(record.tree);
    grouped.set(record.sponsorEmail, entry);
  }
  return grouped;
}

export function buildAnnualImpactEmail(impact: SponsorYearImpact): AnnualImpactEmailContent {
  return buildAnnualImpactEmailContent({
    ...impact,
    dashboardUrl: `${SITE_URL()}/sponsor`,
    imageUrl: buildAnnualImpactImageUrl(SITE_URL(), {
      name: impact.sponsorName,
      year: impact.year,
      trees: impact.totalTrees,
      co2Kg: impact.co2AbsorbedKg,
      species: impact.species.length,
      milestones: impact.milestones.length,
    }),
  });
}

/** Sponsors already emailed: `${email}|${year}`. */
const sentLedger = new Set<string>();

/** Test helper — forget which summaries were already sent. */
export function resetAnnualSummaryLedger(): void {
  sentLedger.clear();
}

export interface SendAnnualSummaryOptions {
  /** Injectable clock (tests). */
  now?: Date;
  /** Inject the record set (tests). */
  records?: SponsorshipRecord[];
  /** Send regardless of the date (manual re-runs). */
  force?: boolean;
}

/**
 * Send each sponsor their year-in-review email, at most once per year. Does
 * nothing unless `now` is December 20 (UTC) or `force` is set.
 */
export async function sendAnnualImpactSummaries(
  options: SendAnnualSummaryOptions = {}
): Promise<AnnualSummarySendSummary> {
  const now = options.now ?? new Date();
  const sendDay = isAnnualSummaryDay(now);
  if (!sendDay && !options.force) return { sendDay, eligible: 0, sent: 0, skipped: 0 };

  const year = now.getUTCFullYear();
  const grouped = groupRecordsBySponsor(options.records ?? buildSponsorshipRecords());

  let eligible = 0;
  let sent = 0;
  let skipped = 0;

  for (const [email, { name, trees }] of grouped) {
    const impact = computeSponsorYearImpact({ email, name }, trees, year, now);
    if (impact.totalTrees === 0) continue;
    eligible += 1;

    const key = `${email}|${year}`;
    if (sentLedger.has(key)) {
      skipped += 1;
      continue;
    }

    const content = buildAnnualImpactEmail(impact);
    const delivered = await sendAnnualImpactSummaryEmail({ to: email, ...content });
    // Record the attempt either way so a misconfigured provider does not
    // cause a retry storm on every run.
    sentLedger.add(key);
    if (delivered) sent += 1;
  }

  return { sendDay, eligible, sent, skipped };
}
