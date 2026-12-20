/**
 * Seasonal tree update email content — Issue #1628
 *
 * Pure builder (no I/O): latest field photo, growth stage, health status and
 * field notes for one sponsored tree, personalised with the sponsor's name.
 */

import type { HealthStatus } from '@/lib/tree-health/health-score';

export const HEALTH_STATUS_LABELS: Record<HealthStatus, string> = {
  healthy: 'Healthy',
  fair: 'Fair',
  at_risk: 'Needs attention',
  critical: 'Critical',
};

export const HEALTH_STATUS_DESCRIPTIONS: Record<HealthStatus, string> = {
  healthy: 'Growing vigorously with no concerns raised by the field team.',
  fair: 'Growing steadily; the field team is keeping a close eye on it.',
  at_risk: 'Under stress; the field team has stepped in with remedial care.',
  critical: 'In poor condition; the field team is actively intervening.',
};

export interface SeasonalUpdateEmailInput {
  sponsorName: string;
  /** Public tree reference shown to sponsors, e.g. `HRV-2024-0001`. */
  treeId: string;
  species: string;
  projectName: string;
  region: string;
  /** ISO-8601 planting date. */
  plantedAt: string;
  /** Period covered by this update, e.g. `Q4 2026 (Oct - Dec)`. */
  periodLabel: string;
  growthStageLabel: string;
  growthStageDescription: string;
  healthStatus: HealthStatus;
  healthScore: number;
  /** ISO-8601 date of the field team reading behind this update. */
  observedAt: string;
  observerName?: string | null;
  latestFieldNote?: string | null;
  latestPhotoUrl?: string | null;
  /** Absolute link to the tree page. */
  treeUrl: string;
  /** Absolute link to the sponsor's notification settings. */
  preferencesUrl: string;
  /** Signed one-click unsubscribe link (RFC 8058), when configured. */
  unsubscribeUrl?: string | null;
  /** Cadence label, e.g. `Every 3 months`. */
  frequencyLabel: string;
}

export interface SeasonalUpdateEmailContent {
  subject: string;
  text: string;
  html: string;
}

function escapeHtml(value: string): string {
  return value.replace(
    /[&<>'"]/g,
    (character) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' })[character] ??
      character
  );
}

function formatDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleDateString('en-US', {
    month: 'long',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

function tableRow(label: string, value: string): string {
  return `<tr><td style="padding:4px 12px 4px 0;color:#666;">${escapeHtml(label)}</td><td style="padding:4px 0;">${escapeHtml(value)}</td></tr>`;
}

export function buildSeasonalUpdateEmailContent(
  input: SeasonalUpdateEmailInput
): SeasonalUpdateEmailContent {
  const healthLabel = HEALTH_STATUS_LABELS[input.healthStatus];
  const healthDescription = HEALTH_STATUS_DESCRIPTIONS[input.healthStatus];
  const subject = `${input.sponsorName}, your ${input.species} tree ${input.treeId} - ${input.periodLabel} update`;
  const fieldCheck = `Last field check: ${formatDate(input.observedAt)}${
    input.observerName ? ` by ${input.observerName}` : ''
  }`;

  const textLines = [
    `Hi ${input.sponsorName},`,
    '',
    `Here is your ${input.periodLabel} update for tree ${input.treeId}.`,
    '',
    'Tree details',
    `  Species: ${input.species}`,
    `  Project: ${input.projectName}`,
    `  Region: ${input.region}`,
    `  Planted: ${formatDate(input.plantedAt)}`,
    `  Growth stage: ${input.growthStageLabel} - ${input.growthStageDescription}`,
    `  Health: ${healthLabel} (${input.healthScore}/100) - ${healthDescription}`,
    `  ${fieldCheck}`,
  ];

  if (input.latestFieldNote) {
    textLines.push(`  Field notes: ${input.latestFieldNote}`);
  }
  if (input.latestPhotoUrl) {
    textLines.push('', `Latest field photo: ${input.latestPhotoUrl}`);
  }

  textLines.push(
    '',
    `View your tree: ${input.treeUrl}`,
    '',
    `You receive these updates ${input.frequencyLabel.toLowerCase()}. Change how often you hear from us, or opt out, in your account settings: ${input.preferencesUrl}`
  );
  if (input.unsubscribeUrl) {
    textLines.push('', `Unsubscribe from seasonal tree updates: ${input.unsubscribeUrl}`);
  }

  const photo = input.latestPhotoUrl
    ? `<img src="${escapeHtml(input.latestPhotoUrl)}" alt="Latest field photo of tree ${escapeHtml(input.treeId)}" style="max-width:100%;border-radius:8px;margin:12px 0;"/>`
    : '';
  const rows = [
    tableRow('Species', input.species),
    tableRow('Project', input.projectName),
    tableRow('Region', input.region),
    tableRow('Planted', formatDate(input.plantedAt)),
    tableRow('Field check', fieldCheck),
    input.latestFieldNote ? tableRow('Field notes', input.latestFieldNote) : '',
  ].join('');
  const unsubscribe = input.unsubscribeUrl
    ? `<p style="font-size:12px;color:#666;">Or <a href="${escapeHtml(input.unsubscribeUrl)}">unsubscribe from seasonal tree updates</a>.</p>`
    : '';

  const html = [
    `<p>Hi ${escapeHtml(input.sponsorName)},</p>`,
    `<p>Here is your <strong>${escapeHtml(input.periodLabel)}</strong> update for tree <strong>${escapeHtml(input.treeId)}</strong>.</p>`,
    photo,
    `<h3 style="margin-bottom:4px;">Growth stage</h3>`,
    `<p style="margin-top:0;"><strong>${escapeHtml(input.growthStageLabel)}</strong> - ${escapeHtml(input.growthStageDescription)}</p>`,
    `<h3 style="margin-bottom:4px;">Health status</h3>`,
    `<p style="margin-top:0;"><strong>${escapeHtml(healthLabel)} (${input.healthScore}/100)</strong> - ${escapeHtml(healthDescription)}</p>`,
    `<table style="border-collapse:collapse;margin:12px 0;">${rows}</table>`,
    `<p><a href="${escapeHtml(input.treeUrl)}" style="display:inline-block;background:#00b36b;color:#fff;padding:10px 18px;border-radius:6px;text-decoration:none;">View your tree</a></p>`,
    `<p style="font-size:12px;color:#666;">You receive these updates ${escapeHtml(input.frequencyLabel.toLowerCase())}. <a href="${escapeHtml(input.preferencesUrl)}">Change your frequency or opt out</a> in your account settings.</p>`,
    unsubscribe,
    `<p>Thanks,<br/>The Harvesta Team</p>`,
  ].join('');

  return { subject, text: textLines.join('\n'), html };
}
