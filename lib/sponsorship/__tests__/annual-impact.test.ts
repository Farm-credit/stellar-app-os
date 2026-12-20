import { beforeEach, describe, expect, it, vi } from 'vitest';

import { sendAnnualImpactSummaryEmail } from '@/lib/email/sendgrid';
import type { Tree } from '@/lib/types/tree';
import type { SponsorshipRecord } from '../anniversary';
import {
  buildAnnualImpactEmail,
  computeSponsorYearImpact,
  groupRecordsBySponsor,
  isAnnualSummaryDay,
  resetAnnualSummaryLedger,
  sendAnnualImpactSummaries,
} from '../annual-impact';

vi.mock('@/lib/email/sendgrid', () => ({
  sendAnnualImpactSummaryEmail: vi.fn(() => Promise.resolve(true)),
}));

const emailMock = vi.mocked(sendAnnualImpactSummaryEmail);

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

const SPONSOR = { email: 'alice.johnson@example.org', name: 'Alice Johnson' };
const SEND_DAY = new Date('2026-12-20T09:00:00Z');

const TREES: Tree[] = [
  makeTree(),
  makeTree({
    id: 'tree-test-2',
    treeId: 'HRV-2026-0002',
    species: 'Moringa',
    plantedAt: '2026-02-01T00:00:00Z',
  }),
  makeTree({
    id: 'tree-test-3',
    treeId: 'HRV-2026-0003',
    species: 'Teak',
    plantedAt: '2026-06-15T00:00:00Z',
  }),
];

function records(trees: Tree[], sponsor = SPONSOR): SponsorshipRecord[] {
  return trees.map((tree) => ({ sponsorEmail: sponsor.email, sponsorName: sponsor.name, tree }));
}

describe('Annual impact summary (Issue #1712)', () => {
  beforeEach(() => {
    emailMock.mockClear();
    emailMock.mockResolvedValue(true);
    resetAnnualSummaryLedger();
  });

  it('only sends on December 20 (UTC)', () => {
    expect(isAnnualSummaryDay(SEND_DAY)).toBe(true);
    expect(isAnnualSummaryDay(new Date('2026-12-20T23:59:59Z'))).toBe(true);
    expect(isAnnualSummaryDay(new Date('2026-12-19T23:59:59Z'))).toBe(false);
    expect(isAnnualSummaryDay(new Date('2026-11-20T09:00:00Z'))).toBe(false);
  });

  describe('computeSponsorYearImpact', () => {
    const impact = computeSponsorYearImpact(SPONSOR, TREES, 2026, SEND_DAY);

    it('counts trees funded this year and in total', () => {
      expect(impact.totalTrees).toBe(3);
      expect(impact.treesFundedThisYear).toBe(2);
    });

    it('reports species diversity, most common first', () => {
      expect(impact.species).toEqual([
        { species: 'Teak', count: 2 },
        { species: 'Moringa', count: 1 },
      ]);
    });

    it('counts only CO₂ absorbed during the year', () => {
      expect(impact.co2AbsorbedKg).toBeGreaterThan(0);
      expect(impact.lifetimeCo2Kg).toBeGreaterThan(impact.co2AbsorbedKg);
      // A tree planted this year has the same in-year and lifetime figures.
      const fresh = computeSponsorYearImpact(SPONSOR, [TREES[1]], 2026, SEND_DAY);
      expect(fresh.co2AbsorbedKg).toBe(fresh.lifetimeCo2Kg);
    });

    it('lists milestones that fell in the year only', () => {
      expect(impact.milestones.length).toBeGreaterThan(0);
      for (const milestone of impact.milestones) {
        expect(milestone.occurredAt.startsWith('2026')).toBe(true);
      }
      const labels = impact.milestones.map((m) => `${m.treeId}:${m.label}`);
      expect(labels).toContain('HRV-2026-0002:Planted');
      expect(labels).toContain('HRV-2026-0003:Planted');
      // The 2024 tree was planted in a previous year.
      expect(labels).not.toContain('HRV-2024-0001:Planted');
      expect(labels).not.toContain(expect.stringContaining('Verified'));
    });

    it('ignores failed, unplanted, duplicate and future trees', () => {
      const result = computeSponsorYearImpact(
        SPONSOR,
        [
          TREES[0],
          TREES[0],
          makeTree({ id: 'failed', status: 'failed' }),
          makeTree({ id: 'unplanted', plantedAt: undefined }),
          makeTree({ id: 'future', plantedAt: '2027-01-05T00:00:00Z' }),
        ],
        2026,
        SEND_DAY
      );
      expect(result.totalTrees).toBe(1);
    });
  });

  it('personalises the email with the sponsor name, exact stats and impact image', () => {
    const impact = computeSponsorYearImpact(SPONSOR, TREES, 2026, SEND_DAY);
    const content = buildAnnualImpactEmail(impact);
    expect(content.subject).toContain('Alice Johnson');
    expect(content.subject).toContain('2026');
    expect(content.html).toContain('Hi Alice Johnson');
    expect(content.text).toContain('Trees funded this year: 2');
    expect(content.text).toContain('Trees in your forest: 3');
    expect(content.text).toContain(`${impact.co2AbsorbedKg.toFixed(1)} kg`);
    expect(content.html).toContain('/api/sponsors/annual-impact/image?');
    expect(content.html).toContain('sig=');
  });

  it('groups records by sponsor', () => {
    const grouped = groupRecordsBySponsor([
      ...records(TREES.slice(0, 2)),
      ...records([TREES[2]], { email: 'bob@example.org', name: 'Bob' }),
    ]);
    expect(grouped.get(SPONSOR.email)?.trees).toHaveLength(2);
    expect(grouped.get('bob@example.org')?.trees).toHaveLength(1);
  });

  describe('sendAnnualImpactSummaries', () => {
    const allRecords = [
      ...records(TREES),
      ...records([TREES[0]], { email: 'bob@example.org', name: 'Bob' }),
    ];

    it('does nothing outside December 20', async () => {
      const summary = await sendAnnualImpactSummaries({
        now: new Date('2026-12-19T09:00:00Z'),
        records: allRecords,
      });
      expect(summary).toEqual({ sendDay: false, eligible: 0, sent: 0, skipped: 0 });
      expect(emailMock).not.toHaveBeenCalled();
    });

    it('emails each sponsor once per year', async () => {
      const first = await sendAnnualImpactSummaries({ now: SEND_DAY, records: allRecords });
      expect(first).toEqual({ sendDay: true, eligible: 2, sent: 2, skipped: 0 });
      expect(emailMock).toHaveBeenCalledTimes(2);
      expect(emailMock.mock.calls.map(([params]) => params.to).sort()).toEqual([
        SPONSOR.email,
        'bob@example.org',
      ]);

      const second = await sendAnnualImpactSummaries({ now: SEND_DAY, records: allRecords });
      expect(second).toEqual({ sendDay: true, eligible: 2, sent: 0, skipped: 2 });
      expect(emailMock).toHaveBeenCalledTimes(2);
    });

    it('can be forced on another day', async () => {
      const summary = await sendAnnualImpactSummaries({
        now: new Date('2026-12-22T09:00:00Z'),
        records: allRecords,
        force: true,
      });
      expect(summary.sent).toBe(2);
    });

    it('skips sponsors with no planted trees', async () => {
      const summary = await sendAnnualImpactSummaries({
        now: SEND_DAY,
        records: records([makeTree({ plantedAt: undefined, status: 'funded' })]),
      });
      expect(summary.eligible).toBe(0);
      expect(emailMock).not.toHaveBeenCalled();
    });
  });
});
