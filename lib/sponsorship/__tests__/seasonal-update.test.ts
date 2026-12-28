import { beforeEach, describe, expect, it, vi } from 'vitest';

import { sendSeasonalTreeUpdateEmail } from '@/lib/email/seasonal-update';
import type { Tree } from '@/lib/types/tree';
import type { SponsorshipRecord } from '../records';
import {
  addMonthsUtc,
  buildSeasonalUpdateEmail,
  findDueSeasonalUpdates,
  getSeasonalUpdatePreference,
  isSeasonalUpdateDue,
  lastSeasonalUpdateSentAt,
  notifySeasonalUpdatesForFieldSubmission,
  resetSeasonalUpdateLedger,
  resetSeasonalUpdatePreferences,
  seasonalUpdateSchedule,
  sendDueSeasonalUpdates,
  setSeasonalUpdatePreference,
  type FieldUpdateSnapshot,
} from '../seasonal-update';
import {
  DEFAULT_SEASONAL_UPDATE_FREQUENCY,
  seasonalUpdatePeriodLabel,
} from '../seasonal-update-schema';

vi.mock('@/lib/email/seasonal-update', () => ({
  sendSeasonalTreeUpdateEmail: vi.fn(() => Promise.resolve(true)),
}));

const emailMock = vi.mocked(sendSeasonalTreeUpdateEmail);

function makeTree(overrides: Partial<Tree> = {}): Tree {
  return {
    id: 'tree-test-1',
    treeId: 'HRV-2024-0001',
    species: 'Teak',
    region: 'Kano, Nigeria',
    status: 'verified',
    plantedAt: '2024-03-12T08:00:00Z',
    lat: 12.04,
    lng: 8.48,
    co2OffsetKgPerYear: 22,
    projectName: 'Northern Savanna Reforestation',
    ...overrides,
  };
}

const RECORD: SponsorshipRecord = {
  sponsorEmail: 'sponsor@example.org',
  sponsorName: 'Test Sponsor',
  tree: makeTree(),
};

function fieldUpdate(observedAt: string, overrides: Partial<FieldUpdateSnapshot> = {}) {
  return (): FieldUpdateSnapshot => ({
    observedAt,
    healthScore: 86,
    healthStatus: 'healthy',
    note: 'Canopy filling out well after seasonal rainfall.',
    observerName: 'Amina Yusuf',
    ...overrides,
  });
}

beforeEach(() => {
  emailMock.mockClear();
  emailMock.mockResolvedValue(true);
  resetSeasonalUpdateLedger();
  resetSeasonalUpdatePreferences();
});

describe('Seasonal tree update cadence (Issue #1628)', () => {
  it('adds calendar months in UTC and clamps short months', () => {
    expect(addMonthsUtc(new Date('2026-11-30T10:00:00Z'), 3).toISOString()).toBe(
      '2027-02-28T10:00:00.000Z'
    );
    expect(addMonthsUtc(new Date('2024-01-31T00:00:00Z'), 1).toISOString()).toBe(
      '2024-02-29T00:00:00.000Z'
    );
  });

  it('anchors the cadence on planting date, then on the last update', () => {
    const first = seasonalUpdateSchedule('2024-03-12T08:00:00Z', null, 'quarterly');
    expect(first?.anchor.toISOString()).toBe('2024-03-12T08:00:00.000Z');
    expect(first?.dueAt.toISOString()).toBe('2024-06-12T08:00:00.000Z');

    const second = seasonalUpdateSchedule(
      '2024-03-12T08:00:00Z',
      '2026-09-01T00:00:00Z',
      'quarterly'
    );
    expect(second?.dueAt.toISOString()).toBe('2026-12-01T00:00:00.000Z');
  });

  it('returns no schedule for opted-out sponsors or unplanted trees', () => {
    expect(seasonalUpdateSchedule('2024-03-12T08:00:00Z', null, 'off')).toBeNull();
    expect(seasonalUpdateSchedule(undefined, null, 'quarterly')).toBeNull();
    expect(seasonalUpdateSchedule('not-a-date', null, 'quarterly')).toBeNull();
  });

  it('is due only when the cadence elapsed and fresh field data exists', () => {
    const now = new Date('2026-12-20T00:00:00Z');

    expect(
      isSeasonalUpdateDue({
        plantedAt: '2024-03-12T08:00:00Z',
        frequency: 'quarterly',
        now,
        lastFieldUpdateAt: '2026-12-10T00:00:00Z',
      })
    ).toBe(true);

    // Cadence not elapsed yet.
    expect(
      isSeasonalUpdateDue({
        plantedAt: '2024-03-12T08:00:00Z',
        lastSentAt: '2026-09-01T00:00:00Z',
        frequency: 'semiannual',
        now,
        lastFieldUpdateAt: '2026-11-01T00:00:00Z',
      })
    ).toBe(false);

    // No field data at all.
    expect(
      isSeasonalUpdateDue({
        plantedAt: '2024-03-12T08:00:00Z',
        frequency: 'quarterly',
        now,
        lastFieldUpdateAt: null,
      })
    ).toBe(false);

    // Field data older than the last update the sponsor received.
    expect(
      isSeasonalUpdateDue({
        plantedAt: '2024-03-12T08:00:00Z',
        lastSentAt: '2026-09-01T00:00:00Z',
        frequency: 'quarterly',
        now,
        lastFieldUpdateAt: '2026-08-01T00:00:00Z',
      })
    ).toBe(false);

    // Opted out.
    expect(
      isSeasonalUpdateDue({
        plantedAt: '2024-03-12T08:00:00Z',
        frequency: 'off',
        now,
        lastFieldUpdateAt: '2026-12-10T00:00:00Z',
      })
    ).toBe(false);
  });

  it('labels the period for each cadence', () => {
    const now = new Date('2026-11-05T00:00:00Z');
    expect(seasonalUpdatePeriodLabel('quarterly', now)).toBe('Q4 2026 (Oct - Dec)');
    expect(seasonalUpdatePeriodLabel('semiannual', now)).toBe('H2 2026 (Jul - Dec)');
    expect(seasonalUpdatePeriodLabel('annual', now)).toBe('2026');
  });
});

describe('Seasonal update preferences', () => {
  it('defaults to quarterly updates', () => {
    expect(getSeasonalUpdatePreference('New.Sponsor@Example.org')).toMatchObject({
      sponsorEmail: 'new.sponsor@example.org',
      frequency: DEFAULT_SEASONAL_UPDATE_FREQUENCY,
    });
  });

  it('saves a cadence or opts the sponsor out', () => {
    const saved = setSeasonalUpdatePreference('sponsor@example.org', 'semiannual');
    expect(saved.frequency).toBe('semiannual');
    expect(getSeasonalUpdatePreference('SPONSOR@example.org').frequency).toBe('semiannual');

    setSeasonalUpdatePreference('sponsor@example.org', 'off');
    expect(getSeasonalUpdatePreference('sponsor@example.org').frequency).toBe('off');
  });

  it('rejects unknown cadences', () => {
    expect(() => setSeasonalUpdatePreference('sponsor@example.org', 'weekly' as never)).toThrow(
      /Unknown seasonal update frequency/
    );
  });
});

describe('Selecting due seasonal updates', () => {
  const now = new Date('2026-12-20T00:00:00Z');

  it('builds a personalised update with photo, stage and health', () => {
    const [candidate] = findDueSeasonalUpdates({
      now,
      records: [RECORD],
      fieldUpdate: fieldUpdate('2026-12-10T09:00:00Z'),
    });

    expect(candidate).toBeDefined();
    expect(candidate.periodLabel).toBe('Q4 2026 (Oct - Dec)');
    expect(candidate.frequencyLabel).toBe('Every 3 months');
    expect(candidate.growthStage).toBe('juvenile');
    expect(candidate.growthStageLabel).toBe('Juvenile');
    expect(candidate.latestPhotoUrl).toMatch(/^https?:\/\//);
    expect(candidate.unsubscribeUrl).toContain('/api/sponsor/seasonal-updates/unsubscribe');
    expect(candidate.preferencesUrl).toContain('/sponsor/settings#seasonal-updates');

    const content = buildSeasonalUpdateEmail(candidate);
    expect(content.subject).toContain('Test Sponsor');
    expect(content.subject).toContain('HRV-2024-0001');
    expect(content.text).toContain('Hi Test Sponsor');
    expect(content.text).toContain('Growth stage: Juvenile');
    expect(content.text).toContain('Health: Healthy (86/100)');
    expect(content.text).toContain('Canopy filling out well');
    expect(content.html).toContain('images.unsplash.com');
  });

  it('skips sponsors who opted out and trees without fresh field data', () => {
    setSeasonalUpdatePreference('sponsor@example.org', 'off');
    expect(
      findDueSeasonalUpdates({
        now,
        records: [RECORD],
        fieldUpdate: fieldUpdate('2026-12-10T09:00:00Z'),
      })
    ).toHaveLength(0);

    resetSeasonalUpdatePreferences();
    expect(
      findDueSeasonalUpdates({ now, records: [RECORD], fieldUpdate: () => null })
    ).toHaveLength(0);
  });

  it('respects the sponsor cadence', () => {
    setSeasonalUpdatePreference('sponsor@example.org', 'annual');
    const lastSentAt = () => '2026-05-01T00:00:00Z';

    // Updated in May: an annual sponsor is not due again until the next May.
    expect(
      findDueSeasonalUpdates({
        now: new Date('2026-06-01T00:00:00Z'),
        records: [RECORD],
        fieldUpdate: fieldUpdate('2026-05-20T00:00:00Z'),
        lastSentAt,
      })
    ).toHaveLength(0);

    expect(
      findDueSeasonalUpdates({
        now: new Date('2027-05-20T00:00:00Z'),
        records: [RECORD],
        fieldUpdate: fieldUpdate('2027-05-10T00:00:00Z'),
        lastSentAt,
      })
    ).toHaveLength(1);
  });

  it('ignores failed and unplanted trees', () => {
    const failed = [{ ...RECORD, tree: makeTree({ status: 'failed' }) }];
    const unplanted = [{ ...RECORD, tree: makeTree({ plantedAt: undefined }) }];
    expect(
      findDueSeasonalUpdates({
        now,
        records: failed,
        fieldUpdate: fieldUpdate('2026-12-10T09:00:00Z'),
      })
    ).toHaveLength(0);
    expect(
      findDueSeasonalUpdates({
        now,
        records: unplanted,
        fieldUpdate: fieldUpdate('2026-12-10T09:00:00Z'),
      })
    ).toHaveLength(0);
  });

  it('limits updates to the trees the field team just submitted', () => {
    const other: SponsorshipRecord = {
      ...RECORD,
      tree: makeTree({ id: 'tree-test-2', treeId: 'HRV-2024-0002' }),
    };
    const lookup = fieldUpdate('2026-12-10T09:00:00Z');

    const onlyOther = findDueSeasonalUpdates({
      now,
      records: [RECORD, other],
      fieldUpdate: lookup,
      treeIds: ['tree-test-2'],
    });
    expect(onlyOther).toHaveLength(1);
    expect(onlyOther[0].tree.treeId).toBe('HRV-2024-0002');

    expect(
      findDueSeasonalUpdates({
        now,
        records: [RECORD, other],
        fieldUpdate: lookup,
        treeIds: ['tree-unknown'],
      })
    ).toHaveLength(0);
  });
});

describe('Sending seasonal updates', () => {
  const now = new Date('2026-12-20T00:00:00Z');

  it('emails each due update once per cadence window', async () => {
    const first = await sendDueSeasonalUpdates({
      now,
      records: [RECORD],
      fieldUpdate: fieldUpdate('2026-12-10T09:00:00Z'),
    });
    expect(first).toEqual({ due: 1, sent: 1, skipped: 0, optedOut: 0 });
    expect(emailMock).toHaveBeenCalledTimes(1);
    expect(emailMock).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'sponsor@example.org',
        subject: expect.stringContaining('HRV-2024-0001'),
      })
    );
    expect(lastSeasonalUpdateSentAt('sponsor@example.org', 'HRV-2024-0001')).toBe(
      now.toISOString()
    );

    // Same day rerun: the cadence restarts from the send time.
    const second = await sendDueSeasonalUpdates({
      now,
      records: [RECORD],
      fieldUpdate: fieldUpdate('2026-12-10T09:00:00Z'),
    });
    expect(second).toEqual({ due: 0, sent: 0, skipped: 0, optedOut: 0 });
    expect(emailMock).toHaveBeenCalledTimes(1);

    // Three months later, with fresh field data, the next update goes out.
    const nextWindow = await sendDueSeasonalUpdates({
      now: new Date('2027-03-20T00:00:00Z'),
      records: [RECORD],
      fieldUpdate: fieldUpdate('2027-03-15T00:00:00Z'),
    });
    expect(nextWindow).toEqual({ due: 1, sent: 1, skipped: 0, optedOut: 0 });
    expect(emailMock).toHaveBeenCalledTimes(2);
  });

  it('counts an unconfigured mail provider as not sent without retry storms', async () => {
    emailMock.mockResolvedValue(false);

    const first = await sendDueSeasonalUpdates({
      now,
      records: [RECORD],
      fieldUpdate: fieldUpdate('2026-12-10T09:00:00Z'),
    });
    expect(first).toEqual({ due: 1, sent: 0, skipped: 0, optedOut: 0 });

    const retry = await sendDueSeasonalUpdates({
      now,
      records: [RECORD],
      fieldUpdate: fieldUpdate('2026-12-10T09:00:00Z'),
    });
    expect(retry).toEqual({ due: 0, sent: 0, skipped: 0, optedOut: 0 });
  });

  it('reports sponsors who opted out', async () => {
    setSeasonalUpdatePreference('sponsor@example.org', 'off');
    const summary = await sendDueSeasonalUpdates({
      now,
      records: [RECORD],
      fieldUpdate: fieldUpdate('2026-12-10T09:00:00Z'),
    });
    expect(summary).toEqual({ due: 0, sent: 0, skipped: 0, optedOut: 1 });
    expect(emailMock).not.toHaveBeenCalled();
  });

  it('generates updates from field team submission for the submitted trees', async () => {
    const summary = await notifySeasonalUpdatesForFieldSubmission({
      now,
      records: [RECORD],
      fieldUpdate: fieldUpdate('2026-12-10T09:00:00Z'),
      treeIds: ['tree-test-1'],
    });
    expect(summary.sent).toBe(1);
    expect(emailMock).toHaveBeenCalledTimes(1);
  });
});
