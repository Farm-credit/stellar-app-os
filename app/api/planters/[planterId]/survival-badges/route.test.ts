import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GET } from './route';

const mocks = vi.hoisted(() => ({ query: vi.fn(), getPool: vi.fn() }));
vi.mock('@/lib/db/client', () => ({ getPool: mocks.getPool }));

describe('planter survival badge endpoint', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.getPool.mockReturnValue({ query: mocks.query });
  });

  function request(id: string) {
    return GET(new Request('http://localhost/api/planters/' + id + '/survival-badges'), {
      params: Promise.resolve({ planterId: id }),
    });
  }

  it('returns verified outcome counts for the selected planter', async () => {
    mocks.query.mockResolvedValue({ rows: [{ survived: '10', assessed: '12' }] });
    const response = await request('42');
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ summary: { survived: 10, assessed: 12 } });
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(mocks.query).toHaveBeenCalledWith(
      expect.stringContaining('t.verified_at IS NOT NULL'),
      [42]
    );
    expect(mocks.query.mock.calls[0][0]).toContain("t.status IN ('completed', 'failed')");
  });

  it('returns an empty summary for a planter without final outcomes', async () => {
    mocks.query.mockResolvedValue({ rows: [{ survived: '0', assessed: '0' }] });
    expect(await (await request('1')).json()).toEqual({ summary: { survived: 0, assessed: 0 } });
  });

  it('rejects invalid IDs and unknown planters', async () => {
    expect((await request('0')).status).toBe(400);
    expect((await request('1e3')).status).toBe(400);
    expect(mocks.query).not.toHaveBeenCalled();
    mocks.query.mockResolvedValue({ rows: [] });
    expect((await request('2')).status).toBe(404);
  });

  it('returns an unavailable response when data cannot be loaded', async () => {
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
    mocks.query.mockRejectedValue(new Error('database unavailable'));
    expect((await request('1')).status).toBe(503);
    expect(warning).toHaveBeenCalled();
    warning.mockRestore();
  });
});
