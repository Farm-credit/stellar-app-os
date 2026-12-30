import { beforeEach, describe, expect, it, vi } from 'vitest';

const { verifiedWallet, query } = vi.hoisted(() => ({ verifiedWallet: vi.fn(), query: vi.fn() }));
vi.mock('@/lib/recurring-tree/auth', () => ({ verifiedWallet }));
vi.mock('@/lib/db/client', () => ({ getPool: () => ({ query }) }));
import { GET } from './route';

describe('My Forest route', () => {
  beforeEach(() => vi.resetAllMocks());

  it('rejects unauthenticated requests before querying sponsorship records', async () => {
    verifiedWallet.mockResolvedValue(null);
    const response = await GET(
      new Request('https://example.test/api/sponsor/my-forest?sponsor=other')
    );
    expect(response.status).toBe(401);
    expect(query).not.toHaveBeenCalled();
  });

  it('uses only the verified wallet and preserves missing measurements', async () => {
    verifiedWallet.mockResolvedValue('verified-wallet');
    query.mockResolvedValue({
      rows: [{ id: '1', treeId: 'TREE-1', sponsoredAt: '2024-01-01', co2Kg: null }],
    });
    const response = await GET(
      new Request('https://example.test/api/sponsor/my-forest?sponsor=other')
    );
    expect(query).toHaveBeenCalledWith(expect.stringContaining('t.sponsor_wallet = $1'), [
      'verified-wallet',
    ]);
    const data = await response.json();
    expect(data.summary.totalTrees).toBe(1);
    expect(data.summary.co2Kg).toBeNull();
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
  });

  it('returns empty results and reports database failures', async () => {
    verifiedWallet.mockResolvedValue('verified-wallet');
    query
      .mockResolvedValueOnce({ rows: [] })
      .mockRejectedValueOnce(new Error('Database unavailable'));
    const request = new Request('https://example.test/api/sponsor/my-forest');
    expect((await (await GET(request)).json()).summary.totalTrees).toBe(0);
    expect((await GET(request)).status).toBe(503);
  });
});
