import { describe, expect, it } from 'vitest';
import { GET } from './route';

describe('GET /api/gamification/seasonal-competitions', () => {
  it('returns the current season with regional boards and prizes', async () => {
    const res = GET(new Request('http://localhost/api/gamification/seasonal-competitions'));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.season.id).toMatch(/^\d{4}-Q[1-4]$/);
    expect(body.status).toBe('active');
    expect(body.regions).toHaveLength(6);
    expect(body.prizes).toHaveLength(3);
    expect(body.prizes[0].kinds).toContain('merchandise');
    expect(body.prizes[0].kinds).toContain('exclusive-tree-species');
  });

  it('filters to one region and a past season', async () => {
    const res = GET(
      new Request(
        'http://localhost/api/gamification/seasonal-competitions?season=2020-Q1&region=Africa&limit=5'
      )
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.season.id).toBe('2020-Q1');
    expect(body.status).toBe('ended');
    expect(body.regions).toHaveLength(1);
    expect(body.regions[0].region).toBe('Africa');
    expect(body.regions[0].entries.length).toBeLessThanOrEqual(5);
  });

  it('rejects invalid queries with 400', async () => {
    for (const qs of ['season=nope', 'region=Atlantis', 'limit=0']) {
      const res = GET(new Request(`http://localhost/api/gamification/seasonal-competitions?${qs}`));
      expect(res.status).toBe(400);
      const body = await res.json();
      expect(body.details.length).toBeGreaterThan(0);
    }
  });
});
