import { beforeEach, describe, expect, it, vi } from 'vitest';

const { queryMock, getPoolMock } = vi.hoisted(() => {
  const queryMock = vi.fn();
  const getPoolMock = vi.fn(() => ({ query: queryMock }));
  return { queryMock, getPoolMock };
});

vi.mock('@/lib/db/client', () => ({
  getPool: getPoolMock,
}));

import { GET } from './route';

describe('GET /api/species-proposals', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns mapped proposals with serialized bigint fields and timestamps', async () => {
    const createdAt = new Date('2025-01-10T12:00:00.000Z');
    const votingEndsAt = new Date('2025-01-17T12:00:00.000Z');

    queryMock.mockResolvedValueOnce({
      rows: [
        {
          id: 1,
          slug: 'mahogany',
          name: 'Mahogany',
          co2_scaled: 2500,
          maturity_years: 25,
          proposer_address: 'GABCD1234EFGH5678IJKL9012MNOP3456QRST7890UVWX1234YZ56',
          votes_for: 750000n,
          votes_against: '50000',
          status: 'active',
          created_at: createdAt,
          voting_ends_at: votingEndsAt,
          tx_hash: 'txhash123',
          executed_at: null,
        },
      ],
    });

    const request = new Request('http://localhost/api/species-proposals');
    const response = await GET(request);

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      proposals: [
        {
          id: 1,
          slug: 'mahogany',
          name: 'Mahogany',
          co2_scaled: '2500',
          maturity_years: 25,
          proposer_address: 'GABCD1234EFGH5678IJKL9012MNOP3456QRST7890UVWX1234YZ56',
          votes_for: '750000',
          votes_against: '50000',
          status: 'active',
          created_at: '2025-01-10T12:00:00.000Z',
          voting_ends_at: '2025-01-17T12:00:00.000Z',
          tx_hash: 'txhash123',
          executed_at: null,
        },
      ],
    });
    expect(queryMock).toHaveBeenCalledTimes(1);
  });

  it('filters by status when valid status query param is provided', async () => {
    queryMock.mockResolvedValueOnce({ rows: [] });

    const request = new Request('http://localhost/api/species-proposals?status=passed');
    const response = await GET(request);

    expect(response.status).toBe(200);
    expect(queryMock).toHaveBeenCalledWith(expect.stringContaining('WHERE status = $1'), [
      'passed',
    ]);
  });

  it('returns 400 when status query param is invalid', async () => {
    const request = new Request('http://localhost/api/species-proposals?status=invalid');
    const response = await GET(request);

    expect(response.status).toBe(400);
    expect(queryMock).not.toHaveBeenCalled();
  });

  it('returns 500 when database query fails', async () => {
    queryMock.mockRejectedValueOnce(new Error('connection refused'));

    const request = new Request('http://localhost/api/species-proposals');
    const response = await GET(request);

    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toEqual({
      error: 'Failed to load species proposals',
    });
  });
});
