import { describe, expect, it } from 'vitest';
import type { SponsorshipEvent } from '@/lib/leaderboard/liveRankings';
import {
  buildSeasonalCompetition,
  parseSeasonalQuery,
  parseSeasonId,
  seasonForDate,
  seasonStatus,
} from '../seasonal-competitions';

let seq = 0;
function event(partial: Partial<SponsorshipEvent>): SponsorshipEvent {
  seq += 1;
  return {
    id: `e${seq}`,
    sponsorId: 'sp-a',
    sponsorName: 'Alpha',
    region: 'Africa',
    treeType: 'Native',
    trees: 10,
    occurredAt: '2026-11-15T00:00:00.000Z',
    ...partial,
  };
}

const NOW = new Date('2026-12-20T00:00:00.000Z'); // 2026-Q4, active

describe('season windows', () => {
  it('maps a date to its calendar quarter (UTC)', () => {
    expect(seasonForDate(NOW)).toMatchObject({
      id: '2026-Q4',
      startsAt: '2026-10-01T00:00:00.000Z',
      endsAt: '2027-01-01T00:00:00.000Z',
    });
    expect(seasonForDate(new Date('2026-01-01T00:00:00Z')).id).toBe('2026-Q1');
    expect(seasonForDate(new Date('2026-03-31T23:59:59Z')).id).toBe('2026-Q1');
    expect(seasonForDate(new Date('2026-04-01T00:00:00Z')).id).toBe('2026-Q2');
  });

  it('parses season ids and rejects malformed ones', () => {
    expect(parseSeasonId('2026-Q3')?.startsAt).toBe('2026-07-01T00:00:00.000Z');
    expect(parseSeasonId('2026-Q5')).toBeNull();
    expect(parseSeasonId('Q4-2026')).toBeNull();
    expect(parseSeasonId('')).toBeNull();
  });

  it('reports upcoming / active / ended', () => {
    const q4 = parseSeasonId('2026-Q4')!;
    expect(seasonStatus(q4, new Date('2026-09-30T00:00:00Z'))).toBe('upcoming');
    expect(seasonStatus(q4, NOW)).toBe('active');
    expect(seasonStatus(q4, new Date('2027-01-01T00:00:00Z'))).toBe('ended');
  });
});

describe('buildSeasonalCompetition', () => {
  it('ranks sponsors per region by trees inside the season only', () => {
    const result = buildSeasonalCompetition(
      [
        event({ sponsorId: 'sp-a', sponsorName: 'Alpha', trees: 30 }),
        event({ sponsorId: 'sp-a', sponsorName: 'Alpha', trees: 5 }),
        event({ sponsorId: 'sp-b', sponsorName: 'Beta', trees: 20 }),
        // Outside the season window: must not count.
        event({
          sponsorId: 'sp-b',
          sponsorName: 'Beta',
          trees: 999,
          occurredAt: '2026-09-30T23:59:59Z',
        }),
        event({
          sponsorId: 'sp-b',
          sponsorName: 'Beta',
          trees: 999,
          occurredAt: '2027-01-01T00:00:00Z',
        }),
        // Future-dated inside the season: must not count yet.
        event({
          sponsorId: 'sp-b',
          sponsorName: 'Beta',
          trees: 999,
          occurredAt: '2026-12-25T00:00:00Z',
        }),
        event({ sponsorId: 'sp-c', sponsorName: 'Canopy', region: 'Europe', trees: 7 }),
      ],
      { now: NOW }
    );

    expect(result.season.id).toBe('2026-Q4');
    expect(result.status).toBe('active');
    const africa = result.regions.find((r) => r.region === 'Africa')!;
    expect(africa.entries.map((e) => [e.rank, e.sponsorName, e.trees])).toEqual([
      [1, 'Alpha', 35],
      [2, 'Beta', 20],
    ]);
    expect(africa.leader?.sponsorId).toBe('sp-a');
    expect(africa.totals).toEqual({ sponsors: 2, trees: 55 });
    const europe = result.regions.find((r) => r.region === 'Europe')!;
    expect(europe.entries).toHaveLength(1);
    expect(result.totals).toEqual({ sponsors: 3, trees: 62, regions: 6 });
  });

  it('awards podium prizes: merchandise and exclusive species access', () => {
    const events = [40, 30, 20, 10].map((trees, i) =>
      event({ sponsorId: `sp-${i}`, sponsorName: `Sponsor ${i}`, trees })
    );
    const [africa] = buildSeasonalCompetition(events, { now: NOW, region: 'Africa' }).regions;
    expect(africa.entries[0].prize?.kinds).toEqual(['merchandise', 'exclusive-tree-species']);
    expect(africa.entries[1].prize?.kinds).toEqual(['merchandise']);
    expect(africa.entries[2].prize?.kinds).toEqual(['exclusive-tree-species']);
    expect(africa.entries[3].prize).toBeNull();
    // Season still running: prizes are provisional, not final.
    expect(africa.entries.every((e) => !e.prizeFinal)).toBe(true);
  });

  it('shares rank and prize on ties, and finalizes prizes after the season', () => {
    const events = [
      event({
        sponsorId: 'sp-a',
        sponsorName: 'Alpha',
        trees: 50,
        occurredAt: '2026-08-01T00:00:00Z',
      }),
      event({
        sponsorId: 'sp-b',
        sponsorName: 'Beta',
        trees: 50,
        occurredAt: '2026-08-02T00:00:00Z',
      }),
      event({
        sponsorId: 'sp-c',
        sponsorName: 'Gamma',
        trees: 10,
        occurredAt: '2026-08-03T00:00:00Z',
      }),
    ];
    const result = buildSeasonalCompetition(events, {
      season: parseSeasonId('2026-Q3')!,
      region: 'Africa',
      now: NOW,
    });
    expect(result.status).toBe('ended');
    const [africa] = result.regions;
    expect(africa.entries.map((e) => e.rank)).toEqual([1, 1, 3]);
    expect(africa.entries[0].prizeFinal).toBe(true);
    expect(africa.entries[1].prize?.rank).toBe(1);
    expect(africa.entries[2].prize?.kinds).toEqual(['exclusive-tree-species']);
  });

  it('ignores invalid events and respects the per-region limit', () => {
    const events = [
      event({ sponsorId: 'sp-a', trees: 0 }),
      event({ sponsorId: 'sp-b', sponsorName: 'Beta', trees: 5, occurredAt: 'not-a-date' }),
      ...[9, 8, 7].map((trees, i) => event({ sponsorId: `sp-${i}`, sponsorName: `S${i}`, trees })),
    ];
    const [africa] = buildSeasonalCompetition(events, {
      now: NOW,
      region: 'Africa',
      limit: 2,
    }).regions;
    expect(africa.entries.map((e) => e.trees)).toEqual([9, 8]);
    expect(africa.totals.sponsors).toBe(3);
  });

  it('returns empty regional boards when nobody sponsored this season', () => {
    const result = buildSeasonalCompetition([], { now: NOW });
    expect(result.regions).toHaveLength(6);
    expect(result.regions.every((r) => r.entries.length === 0 && r.leader === null)).toBe(true);
    expect(result.totals.trees).toBe(0);
  });
});

describe('parseSeasonalQuery', () => {
  it('accepts defaults and valid params', () => {
    expect(parseSeasonalQuery(new URLSearchParams(''))).toMatchObject({ ok: true, limit: 25 });
    const parsed = parseSeasonalQuery(
      new URLSearchParams('season=2026-Q4&region=Latin%20America&limit=10')
    );
    expect(parsed).toMatchObject({ ok: true, region: 'Latin America', limit: 10 });
    if (parsed.ok) expect(parsed.season?.id).toBe('2026-Q4');
  });

  it('rejects invalid season, region and limit', () => {
    for (const qs of ['season=2026-Q9', 'region=Atlantis', 'limit=0', 'limit=101', 'limit=1.5']) {
      const parsed = parseSeasonalQuery(new URLSearchParams(qs));
      expect(parsed.ok).toBe(false);
      if (!parsed.ok) expect(parsed.errors.length).toBeGreaterThan(0);
    }
  });
});
