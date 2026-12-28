/**
 * Annual sponsor impact summary email content — Issue #1712
 *
 * Pure builder (no I/O): year-in-review stats, species diversity, milestones
 * and a shareable impact image with social share links.
 */

import type { SpeciesCount, YearMilestone } from './annual-impact';

export interface AnnualImpactEmailInput {
  sponsorName: string;
  year: number;
  totalTrees: number;
  treesFundedThisYear: number;
  co2AbsorbedKg: number;
  lifetimeCo2Kg: number;
  species: SpeciesCount[];
  milestones: YearMilestone[];
  /** Absolute link to the sponsor dashboard. */
  dashboardUrl: string;
  /** Absolute URL of the generated shareable impact image. */
  imageUrl?: string;
}

export interface AnnualImpactEmailContent {
  subject: string;
  text: string;
  html: string;
  shareText: string;
  shareUrls: {
    twitter: string;
    facebook: string;
    linkedin: string;
  };
}

/** Milestones listed individually before collapsing into "and N more". */
const MAX_LISTED_MILESTONES = 8;

function escapeHtml(value: string): string {
  return value.replace(
    /[&<>'"]/g,
    (character) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character] ??
      character
  );
}

function plural(count: number, singular: string, pluralForm = `${singular}s`): string {
  return `${count.toLocaleString('en-US')} ${count === 1 ? singular : pluralForm}`;
}

export function formatCo2(kg: number): string {
  return kg >= 1000
    ? `${(kg / 1000).toFixed(2)} tonnes (${Math.round(kg).toLocaleString('en-US')} kg)`
    : `${kg.toFixed(1)} kg`;
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString('en-US', {
    month: 'long',
    day: 'numeric',
    timeZone: 'UTC',
  });
}

export function buildAnnualImpactEmailContent(
  input: AnnualImpactEmailInput
): AnnualImpactEmailContent {
  const name = escapeHtml(input.sponsorName);
  const speciesCount = input.species.length;
  const subject = `🌍 Your ${input.year} impact in review, ${input.sponsorName}`;

  const shareText =
    `In ${input.year} my ${plural(input.totalTrees, 'tree')} absorbed ` +
    `${Math.round(input.co2AbsorbedKg).toLocaleString('en-US')} kg of CO₂ across ` +
    `${plural(speciesCount, 'species', 'species')}. 🌱`;
  const shareTarget = input.imageUrl ?? input.dashboardUrl;
  const shareUrls = {
    twitter: `https://twitter.com/intent/tweet?text=${encodeURIComponent(shareText)}&url=${encodeURIComponent(shareTarget)}`,
    facebook: `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(shareTarget)}`,
    linkedin: `https://www.linkedin.com/sharing/share-offsite/?url=${encodeURIComponent(shareTarget)}`,
  };

  const listed = input.milestones.slice(0, MAX_LISTED_MILESTONES);
  const extraMilestones = input.milestones.length - listed.length;
  const milestoneLine = (milestone: YearMilestone) =>
    `${formatDate(milestone.occurredAt)} — ${milestone.label}${milestone.treeId ? ` (${milestone.treeId})` : ''}`;

  const milestonesHtml = listed.length
    ? `<ul style="padding-left:20px;margin:8px 0;">${listed
        .map((milestone) => `<li>${escapeHtml(milestoneLine(milestone))}</li>`)
        .join('')}${extraMilestones > 0 ? `<li>…and ${extraMilestones} more</li>` : ''}</ul>`
    : `<p style="color:#6b7280;">Your trees are growing steadily — new milestones are on the way.</p>`;

  const speciesHtml = input.species
    .map(
      (entry) =>
        `<span style="display:inline-block;margin:0 6px 6px 0;padding:4px 10px;border-radius:9999px;background:#ecfdf5;color:#065f46;">${escapeHtml(entry.species)} × ${entry.count}</span>`
    )
    .join('');

  const row = (label: string, value: string) => `<tr>
    <td style="padding:8px 12px;border:1px solid #e5e7eb;color:#6b7280;">${label}</td>
    <td style="padding:8px 12px;border:1px solid #e5e7eb;"><strong>${value}</strong></td>
  </tr>`;

  const imageBlock = input.imageUrl
    ? `<img src="${escapeHtml(input.imageUrl)}" alt="${escapeHtml(`${input.sponsorName}'s ${input.year} impact summary`)}" width="480" style="max-width:100%;border-radius:10px;margin:8px 0;" />`
    : '';

  const html = `
<p>Hi ${name},</p>
<p>What a year! Here is everything your sponsorship achieved in <strong>${input.year}</strong>.</p>

<h3>Your ${input.year} at a glance</h3>
<table role="presentation" style="border-collapse:collapse;width:100%;max-width:480px;">
  ${row('Trees funded this year', input.treesFundedThisYear.toLocaleString('en-US'))}
  ${row('Trees in your forest', input.totalTrees.toLocaleString('en-US'))}
  ${row(`CO₂ absorbed in ${input.year}`, formatCo2(input.co2AbsorbedKg))}
  ${row('Lifetime CO₂ absorbed', formatCo2(input.lifetimeCo2Kg))}
  ${row('Species diversity', plural(speciesCount, 'species', 'species'))}
  ${row('Milestones reached', input.milestones.length.toLocaleString('en-US'))}
</table>

<h3>Species in your forest</h3>
<div>${speciesHtml}</div>

<h3>Milestones this year</h3>
${milestonesHtml}

<h3>Share your year</h3>
<div style="border:1px solid #e5e7eb;border-radius:12px;padding:16px;max-width:480px;">
  ${imageBlock}
  <p style="margin:8px 0 12px;color:#6b7280;">${escapeHtml(shareText)}</p>
  <p style="margin:0;">
    <a href="${escapeHtml(shareUrls.twitter)}" style="display:inline-block;margin-right:8px;padding:8px 14px;background:#000;color:#fff;border-radius:6px;text-decoration:none;">Share on X</a>
    <a href="${escapeHtml(shareUrls.facebook)}" style="display:inline-block;margin-right:8px;padding:8px 14px;background:#1877f2;color:#fff;border-radius:6px;text-decoration:none;">Share on Facebook</a>
    <a href="${escapeHtml(shareUrls.linkedin)}" style="display:inline-block;padding:8px 14px;background:#0a66c2;color:#fff;border-radius:6px;text-decoration:none;">Share on LinkedIn</a>
  </p>
  ${input.imageUrl ? `<p style="margin:12px 0 0;"><a href="${escapeHtml(input.imageUrl)}">Download your impact image</a></p>` : ''}
</div>

<p><a href="${escapeHtml(input.dashboardUrl)}" style="display:inline-block;background:#00b36b;color:#fff;padding:10px 18px;border-radius:6px;text-decoration:none;">View your impact dashboard</a></p>
<p>Thank you for growing a healthier future with us. See you in ${input.year + 1}!<br/>The Harvesta Team</p>`;

  const text = `Hi ${input.sponsorName},

Here is everything your sponsorship achieved in ${input.year}.

Trees funded this year: ${input.treesFundedThisYear}
Trees in your forest: ${input.totalTrees}
CO₂ absorbed in ${input.year}: ${formatCo2(input.co2AbsorbedKg)}
Lifetime CO₂ absorbed: ${formatCo2(input.lifetimeCo2Kg)}
Species diversity: ${plural(speciesCount, 'species', 'species')} (${input.species
    .map((entry) => `${entry.species} × ${entry.count}`)
    .join(', ')})

Milestones this year:
${
  listed.length
    ? listed.map((milestone) => `- ${milestoneLine(milestone)}`).join('\n') +
      (extraMilestones > 0 ? `\n- …and ${extraMilestones} more` : '')
    : '- Your trees are growing steadily — new milestones are on the way.'
}
${input.imageUrl ? `\nYour shareable impact image: ${input.imageUrl}\n` : ''}
Share your year:
${shareUrls.twitter}
${shareUrls.facebook}
${shareUrls.linkedin}

View your impact dashboard: ${input.dashboardUrl}

Thank you for growing a healthier future with us. See you in ${input.year + 1}!
The Harvesta Team`;

  return { subject, text, html, shareText, shareUrls };
}
