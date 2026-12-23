import { describe, expect, it } from 'vitest';

import { buildAnnualImpactEmailContent, type AnnualImpactEmailInput } from '../annual-impact-email';

const INPUT: AnnualImpactEmailInput = {
  sponsorName: 'Alice <Johnson>',
  year: 2026,
  totalTrees: 3,
  treesFundedThisYear: 2,
  co2AbsorbedKg: 1234.5,
  lifetimeCo2Kg: 2345.6,
  species: [
    { species: 'Teak', count: 2 },
    { species: 'Moringa', count: 1 },
  ],
  milestones: Array.from({ length: 10 }, (_, index) => ({
    treeId: `HRV-${index}`,
    label: 'Knee-high',
    description: 'Passed 60 cm',
    occurredAt: `2026-0${(index % 9) + 1}-10T00:00:00Z`,
  })),
  dashboardUrl: 'https://farmcredit.app/sponsor',
  imageUrl: 'https://farmcredit.app/api/sponsors/annual-impact/image?name=x&sig=abc',
};

describe('Annual impact email content (Issue #1712)', () => {
  it('summarises trees, CO₂, species diversity and milestones', () => {
    const { html, text } = buildAnnualImpactEmailContent(INPUT);
    expect(text).toContain('Trees funded this year: 2');
    expect(text).toContain('CO₂ absorbed in 2026: 1.23 tonnes (1,235 kg)');
    expect(text).toContain('Species diversity: 2 species (Teak × 2, Moringa × 1)');
    expect(html).toContain('Milestones reached');
    expect(text).toContain('…and 2 more');
  });

  it('escapes the sponsor name in HTML', () => {
    const { html, subject } = buildAnnualImpactEmailContent(INPUT);
    expect(html).toContain('Hi Alice &lt;Johnson&gt;');
    expect(html).not.toContain('<Johnson>');
    expect(subject).toContain('Alice <Johnson>');
  });

  it('includes the shareable image and share links', () => {
    const { html, text, shareUrls } = buildAnnualImpactEmailContent(INPUT);
    expect(html).toContain(
      '<img src="https://farmcredit.app/api/sponsors/annual-impact/image?name=x&amp;sig=abc"'
    );
    expect(text).toContain(`Your shareable impact image: ${INPUT.imageUrl}`);
    expect(shareUrls.twitter).toContain(encodeURIComponent(INPUT.imageUrl!));
    expect(shareUrls.linkedin).toContain('linkedin.com');
  });

  it('falls back gracefully without an image or milestones', () => {
    const { html, shareUrls } = buildAnnualImpactEmailContent({
      ...INPUT,
      imageUrl: undefined,
      milestones: [],
    });
    expect(html).not.toContain('<img');
    expect(html).toContain('new milestones are on the way');
    expect(shareUrls.facebook).toContain(encodeURIComponent(INPUT.dashboardUrl));
  });
});
