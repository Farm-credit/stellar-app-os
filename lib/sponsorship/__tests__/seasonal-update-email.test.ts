import { describe, expect, it } from 'vitest';

import {
  buildSeasonalUpdateEmailContent,
  type SeasonalUpdateEmailInput,
} from '../seasonal-update-email';

const INPUT: SeasonalUpdateEmailInput = {
  sponsorName: 'Alice Johnson',
  treeId: 'HRV-2024-0001',
  species: 'Teak',
  projectName: 'Northern Savanna Reforestation',
  region: 'Kano, Nigeria',
  plantedAt: '2024-03-12T08:00:00Z',
  periodLabel: 'Q4 2026 (Oct - Dec)',
  growthStageLabel: 'Juvenile',
  growthStageDescription: 'Actively growing tree developing trunk strength and canopy.',
  healthStatus: 'fair',
  healthScore: 72,
  observedAt: '2026-12-10T09:00:00Z',
  observerName: 'Amina Yusuf',
  latestFieldNote: 'Light mulching applied after a dry spell.',
  latestPhotoUrl: 'https://images.example.com/trees/hrv-0001/latest.jpg',
  treeUrl: 'https://farmcredit.app/trees/HRV-2024-0001',
  preferencesUrl: 'https://farmcredit.app/sponsor/settings#seasonal-updates',
  unsubscribeUrl: 'https://farmcredit.app/api/sponsor/seasonal-updates/unsubscribe?email=a',
  frequencyLabel: 'Every 3 months',
};

describe('Seasonal update email content (Issue #1628)', () => {
  it('personalises the subject with the sponsor name and tree details', () => {
    const { subject } = buildSeasonalUpdateEmailContent(INPUT);
    expect(subject).toContain('Alice Johnson');
    expect(subject).toContain('Teak');
    expect(subject).toContain('HRV-2024-0001');
    expect(subject).toContain('Q4 2026 (Oct - Dec)');
  });

  it('includes the latest field photo, growth stage and health status', () => {
    const { text, html } = buildSeasonalUpdateEmailContent(INPUT);

    expect(text).toContain(
      'Latest field photo: https://images.example.com/trees/hrv-0001/latest.jpg'
    );
    expect(html).toContain('https://images.example.com/trees/hrv-0001/latest.jpg');
    expect(text).toContain('Growth stage: Juvenile');
    expect(text).toContain('Health: Fair (72/100)');
    expect(html).toContain('Juvenile');
    expect(html).toContain('Fair (72/100)');
  });

  it('includes the field note, observer and tree links', () => {
    const { text, html } = buildSeasonalUpdateEmailContent(INPUT);

    expect(text).toContain('Field notes: Light mulching applied after a dry spell.');
    expect(text).toContain('by Amina Yusuf');
    expect(text).toContain(INPUT.treeUrl);
    expect(html).toContain(INPUT.treeUrl);
  });

  it('explains how to change frequency or opt out', () => {
    const { text, html } = buildSeasonalUpdateEmailContent(INPUT);

    expect(text).toContain('You receive these updates every 3 months.');
    expect(text).toContain(INPUT.preferencesUrl);
    expect(text).toContain(INPUT.unsubscribeUrl!);
    expect(html).toContain(INPUT.preferencesUrl);
    expect(html).toContain('unsubscribe from seasonal tree updates');
  });

  it('escapes field notes supplied by the field team', () => {
    const { html } = buildSeasonalUpdateEmailContent({
      ...INPUT,
      latestFieldNote: '<script>alert("x")</script>',
    });
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;');
  });

  it('omits the photo and unsubscribe blocks when absent', () => {
    const { text, html } = buildSeasonalUpdateEmailContent({
      ...INPUT,
      latestPhotoUrl: null,
      unsubscribeUrl: null,
      latestFieldNote: null,
    });
    expect(text).not.toContain('Latest field photo');
    expect(text).not.toContain('Unsubscribe from seasonal tree updates');
    expect(html).not.toContain('<img');
    expect(html).not.toContain('unsubscribe from seasonal tree updates');
  });
});
