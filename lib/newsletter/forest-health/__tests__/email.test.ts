import { describe, expect, it } from 'vitest';

import { buildForestHealthNewsletterEmail, editionLabel, MAX_LISTED_TREE_UPDATES } from '../email';
import type { NewsletterContent, SponsorTreeSummary } from '../schema';

const CONTENT: NewsletterContent = {
  edition: '2026-12',
  subject: 'December in the forest',
  platformNews: 'We planted our 2 millionth tree.\n\nNew dashboard features are live.',
  featuredStory: 'Mangroves are returning to the <Lagos> lagoon.',
  speciesSpotlight: 'Moringa — the miracle tree.',
  conservationTip: '',
};

const TREES: SponsorTreeSummary = {
  totalTrees: 2,
  updates: [
    {
      treeRef: 'HRV-2026-0001',
      species: 'Teak',
      region: 'Kano, Nigeria',
      headline: 'Verified this month',
      heightCm: 64.4,
      photoUrl: 'https://cdn.example.com/t1.jpg',
    },
    {
      treeRef: 'HRV-2026-0002',
      species: null,
      region: null,
      headline: 'Growing',
      heightCm: null,
      photoUrl: null,
    },
  ],
};

const OPTIONS = {
  dashboardUrl: 'https://farmcredit.app/sponsor',
  preferencesUrl: 'https://farmcredit.app/settings',
  unsubscribeUrl: 'https://farmcredit.app/api/newsletter/unsubscribe?wallet=G1&token=abc',
};

describe('forest health newsletter email (#1703)', () => {
  it('labels the edition month', () => {
    expect(editionLabel('2026-12')).toBe('December 2026');
    expect(editionLabel('2027-01')).toBe('January 2027');
  });

  it('renders the editorial sections and omits empty ones', () => {
    const { html, text, subject } = buildForestHealthNewsletterEmail(CONTENT, TREES, OPTIONS);
    expect(subject).toBe('December in the forest');
    expect(html).toContain('Platform news');
    expect(html).toContain('Featured reforestation story');
    expect(html).toContain('Species spotlight');
    expect(html).not.toContain('Conservation tip');
    // Blank-line separated paragraphs become separate <p> elements.
    expect(html).toContain('2 millionth tree.</p><p');
    expect(text).toContain('PLATFORM NEWS');
    expect(text).not.toContain('CONSERVATION TIP');
  });

  it('escapes editorial content', () => {
    const { html } = buildForestHealthNewsletterEmail(CONTENT, TREES, OPTIONS);
    expect(html).toContain('&lt;Lagos&gt;');
    expect(html).not.toContain('<Lagos>');
  });

  it("includes the subscriber's own tree updates", () => {
    const { html, text } = buildForestHealthNewsletterEmail(CONTENT, TREES, OPTIONS);
    expect(html).toContain('Your trees');
    expect(html).toContain('You support 2 trees');
    expect(text).toContain('- HRV-2026-0001 · Teak · Kano, Nigeria — Verified this month · 64 cm');
    expect(text).toContain('- HRV-2026-0002 — Growing');
    expect(html).toContain('src="https://cdn.example.com/t1.jpg"');
  });

  it('collapses long tree lists', () => {
    const many: SponsorTreeSummary = {
      totalTrees: 9,
      updates: Array.from({ length: 9 }, (_, i) => ({ ...TREES.updates[1], treeRef: `T-${i}` })),
    };
    const { text } = buildForestHealthNewsletterEmail(CONTENT, many, OPTIONS);
    expect(text).toContain(`…and ${9 - MAX_LISTED_TREE_UPDATES} more`);
    expect(text).not.toContain('T-8');
  });

  it('handles sponsors without trees', () => {
    const { html } = buildForestHealthNewsletterEmail(
      CONTENT,
      { totalTrees: 0, updates: [] },
      OPTIONS
    );
    expect(html).toContain('You don&#39;t have any trees yet');
  });

  it('links to preferences and unsubscribe', () => {
    const { html, text } = buildForestHealthNewsletterEmail(CONTENT, TREES, OPTIONS);
    expect(html).toContain('href="https://farmcredit.app/settings"');
    expect(html).toContain('wallet=G1&amp;token=abc');
    expect(text).toContain(`Unsubscribe: ${OPTIONS.unsubscribeUrl}`);
    const withoutLink = buildForestHealthNewsletterEmail(CONTENT, TREES, {
      ...OPTIONS,
      unsubscribeUrl: null,
    });
    expect(withoutLink.html).not.toContain('Unsubscribe');
  });
});
