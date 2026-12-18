import { describe, expect, it, vi } from 'vitest';

import {
  applyNewsletterAction,
  createNewsletter,
  editionWindow,
  getNewsletterPreferences,
  getSponsorTreeSummary,
  NewsletterConflictError,
  toTreeUpdate,
  updateNewsletter,
  type SponsorTreeRow,
} from '../store';

const ROW: SponsorTreeRow = {
  tree_ref: 'HRV-2026-0001',
  status: 'planted',
  region: 'Kano, Nigeria',
  species: 'Teak',
  planted_at: new Date('2026-03-02T00:00:00Z'),
  verified_at: null,
  checkin_month: new Date('2026-10-01T00:00:00Z'),
  height_cm: '118.50',
  image_url: 'https://cdn.example.com/t.jpg',
};

const CONTENT = {
  edition: '2026-12',
  subject: 'December',
  platformNews: '',
  featuredStory: '',
  speciesSpotlight: '',
  conservationTip: '',
};

const fakeDb = (...results: Array<unknown>) => {
  const query = vi.fn();
  for (const result of results) {
    if (result instanceof Error) query.mockRejectedValueOnce(result);
    else query.mockResolvedValueOnce(result);
  }
  return { query } as unknown as Parameters<typeof createNewsletter>[0] & {
    query: ReturnType<typeof vi.fn>;
  };
};

describe('forest health newsletter store (#1703)', () => {
  it('computes the edition month window', () => {
    expect(editionWindow('2026-12')).toEqual({
      start: new Date('2026-12-01T00:00:00Z'),
      end: new Date('2027-01-01T00:00:00Z'),
    });
  });

  describe('toTreeUpdate', () => {
    it('highlights what happened during the edition month', () => {
      expect(
        toTreeUpdate({ ...ROW, verified_at: new Date('2026-12-05T00:00:00Z') }, '2026-12').headline
      ).toBe('Verified this month');
      expect(
        toTreeUpdate({ ...ROW, planted_at: new Date('2026-12-10T00:00:00Z') }, '2026-12').headline
      ).toBe('Planted this month');
      expect(
        toTreeUpdate({ ...ROW, checkin_month: new Date('2026-12-01T00:00:00Z') }, '2026-12')
          .headline
      ).toBe('New field check-in this month');
    });

    it('describes trees without news this month', () => {
      expect(toTreeUpdate(ROW, '2026-12').headline).toBe('Growing — last checked in October 2026');
      expect(toTreeUpdate({ ...ROW, checkin_month: null }, '2026-12').headline).toBe('Growing');
      expect(toTreeUpdate({ ...ROW, status: 'funded' }, '2026-12').headline).toBe(
        'Funded — waiting to be planted'
      );
      expect(toTreeUpdate({ ...ROW, status: 'failed' }, '2026-12').headline).toMatch(
        /^Did not survive/
      );
    });

    it('parses numeric heights', () => {
      const update = toTreeUpdate(ROW, '2026-12');
      expect(update.heightCm).toBe(118.5);
      expect(update.photoUrl).toBe(ROW.image_url);
      expect(toTreeUpdate({ ...ROW, height_cm: null }, '2026-12').heightCm).toBeNull();
    });
  });

  it('lists trees with news this month first and reports the full count', async () => {
    const db = fakeDb({
      rows: [
        { ...ROW, tree_ref: 'A', total: 7 },
        { ...ROW, tree_ref: 'B', planted_at: new Date('2026-12-03T00:00:00Z'), total: 7 },
      ],
    });
    const summary = await getSponsorTreeSummary(db, 'GWALLET', '2026-12');
    expect(summary.totalTrees).toBe(7);
    expect(summary.updates.map((u) => u.treeRef)).toEqual(['B', 'A']);
    const [sql, params] = db.query.mock.calls[0];
    expect(sql).toContain('t.sponsor_wallet = $1');
    expect(params).toEqual(['GWALLET', '2027-01-01T00:00:00.000Z']);
  });

  it('maps duplicate editions to a conflict', async () => {
    const duplicate = Object.assign(new Error('duplicate key'), { code: '23505' });
    await expect(createNewsletter(fakeDb(duplicate), CONTENT)).rejects.toBeInstanceOf(
      NewsletterConflictError
    );
  });

  it('refuses to edit an edition that has already been sent', async () => {
    const db = fakeDb({ rows: [] }, { rows: [{ ...CONTENT, id: 'x', status: 'sent' }] });
    await expect(updateNewsletter(db, 'x', CONTENT)).rejects.toThrow('already sent');
  });

  it('returns null for unknown editions', async () => {
    const db = fakeDb({ rows: [] }, { rows: [] });
    await expect(
      applyNewsletterAction(db, 'missing', { action: 'unschedule' })
    ).resolves.toBeNull();
  });

  it('defaults to not subscribed', async () => {
    await expect(getNewsletterPreferences(fakeDb({ rows: [] }), 'G')).resolves.toEqual({
      optedIn: false,
      email: '',
    });
  });
});
