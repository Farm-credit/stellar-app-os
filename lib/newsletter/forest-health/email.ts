/**
 * Monthly forest health newsletter email content (#1703).
 *
 * Pure builder (no I/O): the editorial sections authored in the admin CMS
 * plus a personalised "Your trees" section for the subscriber.
 */
import type { NewsletterContent, SponsorTreeSummary } from './schema';

export interface NewsletterEmailContent {
  subject: string;
  html: string;
  text: string;
}

export interface NewsletterEmailOptions {
  /** Absolute link to the sponsor dashboard. */
  dashboardUrl: string;
  /** Signed one-click unsubscribe link, when signing is configured. */
  unsubscribeUrl?: string | null;
  /** Absolute link to notification preferences. */
  preferencesUrl: string;
}

/** Updates listed individually before collapsing into "and N more". */
export const MAX_LISTED_TREE_UPDATES = 5;

const EDITORIAL_SECTIONS: Array<{ key: keyof NewsletterContent; title: string }> = [
  { key: 'platformNews', title: 'Platform news' },
  { key: 'featuredStory', title: 'Featured reforestation story' },
  { key: 'speciesSpotlight', title: 'Species spotlight' },
  { key: 'conservationTip', title: 'Conservation tip' },
];

function escapeHtml(value: string): string {
  return value.replace(
    /[&<>'"]/g,
    (character) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character] ??
      character
  );
}

/** Blank-line separated paragraphs; single newlines become line breaks. */
function paragraphsHtml(body: string): string {
  return body
    .split(/\n\s*\n/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean)
    .map(
      (paragraph) =>
        `<p style="margin:0 0 12px;line-height:1.5;">${escapeHtml(paragraph).replace(/\n/g, '<br />')}</p>`
    )
    .join('');
}

/** `'2026-12'` → `'December 2026'` */
export function editionLabel(edition: string): string {
  const [year, month] = edition.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, 1)).toLocaleDateString('en-US', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

function treeLine(update: SponsorTreeSummary['updates'][number]): string {
  const species = update.species ? ` · ${update.species}` : '';
  const region = update.region ? ` · ${update.region}` : '';
  const height = update.heightCm !== null ? ` · ${Math.round(update.heightCm)} cm` : '';
  return `${update.treeRef}${species}${region} — ${update.headline}${height}`;
}

export function buildForestHealthNewsletterEmail(
  content: NewsletterContent,
  trees: SponsorTreeSummary,
  options: NewsletterEmailOptions
): NewsletterEmailContent {
  const label = editionLabel(content.edition);
  const sections = EDITORIAL_SECTIONS.filter(({ key }) => content[key].trim().length > 0);

  const listed = trees.updates.slice(0, MAX_LISTED_TREE_UPDATES);
  const extra = trees.updates.length - listed.length;

  const treesIntro =
    trees.totalTrees === 0
      ? "You don't have any trees yet — sponsor your first one and it will appear here next month."
      : `You support ${trees.totalTrees} ${trees.totalTrees === 1 ? 'tree' : 'trees'}. Here's how they're doing:`;

  const treesHtml = listed
    .map((update) => {
      const photo = update.photoUrl
        ? `<img src="${escapeHtml(update.photoUrl)}" alt="Latest photo of ${escapeHtml(update.treeRef)}" width="96" style="width:96px;height:auto;border-radius:6px;margin-right:12px;vertical-align:top;" />`
        : '';
      return `<li style="margin:0 0 12px;list-style:none;">${photo}<span>${escapeHtml(treeLine(update))}</span></li>`;
    })
    .join('');

  const footerLinks = [
    `<a href="${escapeHtml(options.preferencesUrl)}">Manage notification preferences</a>`,
    options.unsubscribeUrl ? `<a href="${escapeHtml(options.unsubscribeUrl)}">Unsubscribe</a>` : '',
  ]
    .filter(Boolean)
    .join(' · ');

  const html = `<div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;color:#111827;">
<p style="color:#047857;font-weight:600;letter-spacing:0.04em;margin:0;">FOREST HEALTH · ${escapeHtml(label.toUpperCase())}</p>
<h1 style="font-size:24px;margin:8px 0 20px;">${escapeHtml(content.subject)}</h1>
${sections
  .map(
    ({ key, title }) =>
      `<h2 style="font-size:18px;margin:24px 0 8px;">${title}</h2>${paragraphsHtml(content[key])}`
  )
  .join('\n')}
<div style="margin:28px 0;padding:16px;border:1px solid #d1fae5;border-radius:12px;background:#f0fdf4;">
<h2 style="font-size:18px;margin:0 0 8px;">Your trees</h2>
<p style="margin:0 0 12px;">${escapeHtml(treesIntro)}</p>
${treesHtml ? `<ul style="padding:0;margin:0;">${treesHtml}</ul>` : ''}
${extra > 0 ? `<p style="margin:0;color:#6b7280;">…and ${extra} more.</p>` : ''}
<p style="margin:12px 0 0;"><a href="${escapeHtml(options.dashboardUrl)}" style="color:#047857;font-weight:600;">See all your trees</a></p>
</div>
<p style="font-size:12px;color:#6b7280;margin-top:32px;">You are receiving this because you opted in to the monthly forest health newsletter. ${footerLinks}</p>
</div>`;

  const text = [
    `FOREST HEALTH · ${label}`,
    content.subject,
    '',
    ...sections.flatMap(({ key, title }) => [title.toUpperCase(), content[key].trim(), '']),
    'YOUR TREES',
    treesIntro,
    ...listed.map((update) => `- ${treeLine(update)}`),
    ...(extra > 0 ? [`- …and ${extra} more`] : []),
    `See all your trees: ${options.dashboardUrl}`,
    '',
    `Manage notification preferences: ${options.preferencesUrl}`,
    ...(options.unsubscribeUrl ? [`Unsubscribe: ${options.unsubscribeUrl}`] : []),
  ].join('\n');

  return { subject: content.subject, html, text };
}
