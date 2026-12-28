/**
 * Seasonal tree update emails — Issue #1628
 *
 * Sponsors receive an update every three months (the default cadence) with the
 * latest field photo, growth stage and health status of each tree they
 * sponsored. Generation is triggered by field team data submission — see
 * `notifySeasonalUpdatesForFieldSubmission` — and the daily worker is the
 * safety net for submissions that arrive mid-period.
 *
 * Sponsor↔tree attribution and field data reuse the repo's deterministic
 * mock conventions (`buildSponsorshipRecords` and the tree health store).
 */

import type { HealthStatus } from '@/lib/tree-health/health-score';
import { getTreeHealthSummary } from '@/lib/tree-health/store';
import {
  GROWTH_STAGE_DESCRIPTIONS,
  GROWTH_STAGE_LABELS,
  deriveGrowthStage,
} from '@/lib/tree-growth/stages';
import { buildTreeGrowthTimeline } from '@/lib/tree-growth/timeline';
import { sendSeasonalTreeUpdateEmail } from '@/lib/email/seasonal-update';
import type { Tree, TreeGrowthStage } from '@/lib/types/tree';
import { buildSponsorshipRecords, type SponsorshipRecord } from './records';
import {
  buildSeasonalUpdateEmailContent,
  type SeasonalUpdateEmailContent,
} from './seasonal-update-email';
import {
  SEASONAL_UPDATE_FREQUENCY_META,
  SEASONAL_UPDATE_INTERVAL_MONTHS,
  defaultSeasonalUpdatePreference,
  isSeasonalUpdateFrequency,
  seasonalUpdatePeriodLabel,
  type SeasonalUpdateFrequency,
  type SeasonalUpdatePreference,
} from './seasonal-update-schema';
import { buildSeasonalUpdateUnsubscribeUrl } from './seasonal-update-unsubscribe';

const SITE_URL = () => process.env.NEXT_PUBLIC_APP_URL ?? 'https://farmcredit.app';

/** Latest field team reading for a tree. */
export interface FieldUpdateSnapshot {
  /** ISO-8601 timestamp of the reading. */
  observedAt: string;
  healthScore: number;
  healthStatus: HealthStatus;
  note: string | null;
  observerName: string | null;
}

export type FieldUpdateLookup = (tree: Tree) => FieldUpdateSnapshot | null;

export type SeasonalPreferenceLookup = (sponsorEmail: string) => SeasonalUpdatePreference;

// ─── Sponsor preferences ─────────────────────────────────────────────────────

const preferences = new Map<string, SeasonalUpdatePreference>();

/** Preference for a sponsor, defaulting to quarterly updates. */
export function getSeasonalUpdatePreference(sponsorEmail: string): SeasonalUpdatePreference {
  const key = sponsorEmail.trim().toLowerCase();
  return preferences.get(key) ?? defaultSeasonalUpdatePreference(key);
}

/** Save a sponsor's cadence. `off` opts them out of seasonal updates. */
export function setSeasonalUpdatePreference(
  sponsorEmail: string,
  frequency: SeasonalUpdateFrequency,
  now = new Date()
): SeasonalUpdatePreference {
  if (!isSeasonalUpdateFrequency(frequency)) {
    throw new Error(`Unknown seasonal update frequency: ${String(frequency)}`);
  }
  const key = sponsorEmail.trim().toLowerCase();
  const preference: SeasonalUpdatePreference = {
    sponsorEmail: key,
    frequency,
    updatedAt: now.toISOString(),
  };
  preferences.set(key, preference);
  return preference;
}

/** Test helper — forget every saved preference. */
export function resetSeasonalUpdatePreferences(): void {
  preferences.clear();
}

// ─── Field data ──────────────────────────────────────────────────────────────

/** Reads the newest health observation recorded by the field team. */
export function defaultFieldUpdateLookup(tree: Tree): FieldUpdateSnapshot | null {
  const { latestObservation } = getTreeHealthSummary(tree.id);
  if (!latestObservation) return null;
  return {
    observedAt: latestObservation.observedAt,
    healthScore: latestObservation.healthScore,
    healthStatus: latestObservation.healthStatus,
    note: latestObservation.notes?.trim() || null,
    observerName: latestObservation.observerName || null,
  };
}

function latestPhotoUrl(tree: Tree): string | null {
  const { photos } = buildTreeGrowthTimeline(tree);
  const latest = photos.length > 0 ? photos[photos.length - 1] : undefined;
  return latest?.imageUrl ?? tree.imageUrl ?? null;
}

// ─── Cadence ─────────────────────────────────────────────────────────────────

/** Add calendar months in UTC, clamping to the last day of shorter months. */
export function addMonthsUtc(date: Date, months: number): Date {
  const result = new Date(date.getTime());
  const day = result.getUTCDate();
  result.setUTCDate(1);
  result.setUTCMonth(result.getUTCMonth() + months);
  const daysInTargetMonth = new Date(
    Date.UTC(result.getUTCFullYear(), result.getUTCMonth() + 1, 0)
  ).getUTCDate();
  result.setUTCDate(Math.min(day, daysInTargetMonth));
  return result;
}

export interface SeasonalUpdateSchedule {
  /** Planting date, or the last update sent — whichever is later. */
  anchor: Date;
  /** When the next update becomes due. */
  dueAt: Date;
  intervalMonths: number;
}

/** Cadence window for a tree, or `null` when updates are off or unplanted. */
export function seasonalUpdateSchedule(
  plantedAt: string | null | undefined,
  lastSentAt: string | null | undefined,
  frequency: SeasonalUpdateFrequency
): SeasonalUpdateSchedule | null {
  const intervalMonths = SEASONAL_UPDATE_INTERVAL_MONTHS[frequency];
  if (intervalMonths === null) return null;

  const planted = plantedAt ? new Date(plantedAt) : null;
  if (!planted || Number.isNaN(planted.getTime())) return null;

  const last = lastSentAt ? new Date(lastSentAt) : null;
  const anchor = last && !Number.isNaN(last.getTime()) && last > planted ? last : planted;

  return { anchor, dueAt: addMonthsUtc(anchor, intervalMonths), intervalMonths };
}

export interface SeasonalUpdateDueInput {
  plantedAt: string | null | undefined;
  lastSentAt?: string | null;
  frequency: SeasonalUpdateFrequency;
  now: Date;
  /** When the field team last submitted data for the tree. */
  lastFieldUpdateAt?: string | null;
}

/**
 * An update is due when the cadence has elapsed and the field team has
 * submitted data the sponsor has not seen yet.
 */
export function isSeasonalUpdateDue(input: SeasonalUpdateDueInput): boolean {
  const schedule = seasonalUpdateSchedule(input.plantedAt, input.lastSentAt, input.frequency);
  if (!schedule) return false;
  if (input.now.getTime() < schedule.dueAt.getTime()) return false;
  if (!input.lastFieldUpdateAt) return false;

  const fieldUpdateAt = new Date(input.lastFieldUpdateAt);
  if (Number.isNaN(fieldUpdateAt.getTime())) return false;

  return (
    fieldUpdateAt.getTime() > schedule.anchor.getTime() &&
    fieldUpdateAt.getTime() <= input.now.getTime()
  );
}

// ─── Sent ledger ─────────────────────────────────────────────────────────────

interface SeasonalUpdateSendRecord {
  sentAt: string;
  periodStart: string;
}

const sentLedger = new Map<string, SeasonalUpdateSendRecord>();

function ledgerKey(sponsorEmail: string, treeId: string): string {
  return `${sponsorEmail.trim().toLowerCase()}|${treeId}`;
}

/** When the sponsor last received a seasonal update for this tree. */
export function lastSeasonalUpdateSentAt(sponsorEmail: string, treeId: string): string | null {
  return sentLedger.get(ledgerKey(sponsorEmail, treeId))?.sentAt ?? null;
}

/** Test helper — forget which updates were already emailed. */
export function resetSeasonalUpdateLedger(): void {
  sentLedger.clear();
}

// ─── Candidate selection ─────────────────────────────────────────────────────

export interface SeasonalUpdateCandidate {
  sponsorEmail: string;
  sponsorName: string;
  tree: Tree;
  frequency: SeasonalUpdateFrequency;
  /** e.g. `Every 3 months`. */
  frequencyLabel: string;
  /** e.g. `Q4 2026 (Oct - Dec)`. */
  periodLabel: string;
  /** ISO-8601 timestamp when the update became due. */
  dueAt: string;
  lastSentAt: string | null;
  fieldUpdate: FieldUpdateSnapshot;
  growthStage: TreeGrowthStage;
  growthStageLabel: string;
  growthStageDescription: string;
  latestPhotoUrl: string | null;
  treeUrl: string;
  preferencesUrl: string;
  unsubscribeUrl: string | null;
}

export interface FindSeasonalUpdatesOptions {
  /** Injectable clock (tests). */
  now?: Date;
  /** Inject the record set (tests). */
  records?: SponsorshipRecord[];
  /** Inject sponsor preferences (tests). */
  preference?: SeasonalPreferenceLookup;
  /** Inject field team data (tests). */
  fieldUpdate?: FieldUpdateLookup;
  /** Override the sent ledger (tests). */
  lastSentAt?: (record: SponsorshipRecord) => string | null;
  /** Restrict to trees the field team just submitted data for. */
  treeIds?: string[];
}

function matchesTreeFilter(tree: Tree, treeIds: Set<string>): boolean {
  return treeIds.has(tree.id) || treeIds.has(tree.treeId);
}

/** Seasonal updates due on `now` for the given sponsorship records. */
export function findDueSeasonalUpdates(
  options: FindSeasonalUpdatesOptions = {}
): SeasonalUpdateCandidate[] {
  const now = options.now ?? new Date();
  const records = options.records ?? buildSponsorshipRecords();
  const preference = options.preference ?? getSeasonalUpdatePreference;
  const fieldUpdate = options.fieldUpdate ?? defaultFieldUpdateLookup;
  const lastSentAtFor =
    options.lastSentAt ??
    ((record) => lastSeasonalUpdateSentAt(record.sponsorEmail, record.tree.treeId));
  const treeFilter = options.treeIds ? new Set(options.treeIds) : null;

  const candidates: SeasonalUpdateCandidate[] = [];

  for (const record of records) {
    if (treeFilter && !matchesTreeFilter(record.tree, treeFilter)) continue;
    if (!record.tree.plantedAt || record.tree.status === 'failed') continue;

    const { frequency } = preference(record.sponsorEmail);
    if (frequency === 'off') continue;

    const lastSentAt = lastSentAtFor(record);
    const field = fieldUpdate(record.tree);
    if (!field) continue;

    const due = isSeasonalUpdateDue({
      plantedAt: record.tree.plantedAt,
      lastSentAt,
      frequency,
      now,
      lastFieldUpdateAt: field.observedAt,
    });
    if (!due) continue;

    const schedule = seasonalUpdateSchedule(record.tree.plantedAt, lastSentAt, frequency);
    if (!schedule) continue;

    const growthStage = deriveGrowthStage(record.tree, now.getTime());
    const treeId = record.tree.treeId;

    candidates.push({
      sponsorEmail: record.sponsorEmail,
      sponsorName: record.sponsorName,
      tree: record.tree,
      frequency,
      frequencyLabel: SEASONAL_UPDATE_FREQUENCY_META[frequency].label,
      periodLabel: seasonalUpdatePeriodLabel(frequency, now),
      dueAt: schedule.dueAt.toISOString(),
      lastSentAt,
      fieldUpdate: field,
      growthStage,
      growthStageLabel: GROWTH_STAGE_LABELS[growthStage],
      growthStageDescription: GROWTH_STAGE_DESCRIPTIONS[growthStage],
      latestPhotoUrl: latestPhotoUrl(record.tree),
      treeUrl: `${SITE_URL()}/trees/${encodeURIComponent(treeId)}`,
      preferencesUrl: `${SITE_URL()}/sponsor/settings#seasonal-updates`,
      unsubscribeUrl: buildSeasonalUpdateUnsubscribeUrl(SITE_URL(), record.sponsorEmail),
    });
  }

  return candidates;
}

export function buildSeasonalUpdateEmail(
  candidate: SeasonalUpdateCandidate
): SeasonalUpdateEmailContent {
  return buildSeasonalUpdateEmailContent({
    sponsorName: candidate.sponsorName,
    treeId: candidate.tree.treeId,
    species: candidate.tree.species,
    projectName: candidate.tree.projectName,
    region: candidate.tree.region,
    plantedAt: candidate.tree.plantedAt ?? '',
    periodLabel: candidate.periodLabel,
    growthStageLabel: candidate.growthStageLabel,
    growthStageDescription: candidate.growthStageDescription,
    healthStatus: candidate.fieldUpdate.healthStatus,
    healthScore: candidate.fieldUpdate.healthScore,
    observedAt: candidate.fieldUpdate.observedAt,
    observerName: candidate.fieldUpdate.observerName,
    latestFieldNote: candidate.fieldUpdate.note,
    latestPhotoUrl: candidate.latestPhotoUrl,
    treeUrl: candidate.treeUrl,
    preferencesUrl: candidate.preferencesUrl,
    unsubscribeUrl: candidate.unsubscribeUrl,
    frequencyLabel: candidate.frequencyLabel,
  });
}

// ─── Sending ─────────────────────────────────────────────────────────────────

export interface SeasonalUpdateSendSummary {
  /** Updates that were due on this run. */
  due: number;
  /** Emails accepted by the mail provider. */
  sent: number;
  /** Due updates suppressed because they were already sent this period. */
  skipped: number;
  /** Sponsors left out because they opted out of seasonal updates. */
  optedOut: number;
}

/**
 * Send one email per due seasonal update, at most once per tree per cadence
 * window. Returns how many were due / sent / suppressed.
 */
export async function sendDueSeasonalUpdates(
  options: FindSeasonalUpdatesOptions = {}
): Promise<SeasonalUpdateSendSummary> {
  const now = options.now ?? new Date();
  const candidates = findDueSeasonalUpdates({ ...options, now });
  const records = options.records ?? buildSponsorshipRecords();
  const preference = options.preference ?? getSeasonalUpdatePreference;

  const optedOut = records.filter(
    (record) => preference(record.sponsorEmail).frequency === 'off'
  ).length;

  let sent = 0;
  let skipped = 0;

  for (const candidate of candidates) {
    const key = ledgerKey(candidate.sponsorEmail, candidate.tree.treeId);
    const existing = sentLedger.get(key);
    if (existing && existing.periodStart === candidate.dueAt) {
      skipped += 1;
      continue;
    }

    // Claim the window before sending so concurrent passes cannot email the
    // same sponsor twice. The claim survives a failed send on purpose: retrying
    // every run would otherwise storm the provider while it is misconfigured.
    sentLedger.set(key, { sentAt: now.toISOString(), periodStart: candidate.dueAt });

    const content = buildSeasonalUpdateEmail(candidate);
    const delivered = await sendSeasonalTreeUpdateEmail({
      to: candidate.sponsorEmail,
      ...content,
      unsubscribeUrl: candidate.unsubscribeUrl,
    });
    if (delivered) sent += 1;
  }

  return { due: candidates.length, sent, skipped, optedOut };
}

/**
 * Entry point for field team data submission: generate seasonal updates for
 * the trees the field team just reported on, for sponsors whose cadence is
 * due. Omit `treeIds` to sweep every sponsored tree (daily worker).
 */
export function notifySeasonalUpdatesForFieldSubmission(
  options: FindSeasonalUpdatesOptions = {}
): Promise<SeasonalUpdateSendSummary> {
  return sendDueSeasonalUpdates(options);
}
