import { beforeEach, describe, expect, it, vi } from 'vitest';

const { getPoolMock, getSellerTrustScoresMock } = vi.hoisted(() => ({
  getPoolMock: vi.fn(),
  getSellerTrustScoresMock: vi.fn(),
}));

vi.mock('@/lib/db/client', () => ({
  getPool: getPoolMock,
}));

vi.mock('@/lib/marketplace/seller-trust-score', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/marketplace/seller-trust-score')>();
  return {
    ...actual,
    getSellerTrustScores: getSellerTrustScoresMock,
  };
});

import { GET } from '@/app/api/marketplace/seller-trust/route';

describe('GET /api/marketplace/seller-trust', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getPoolMock.mockReturnValue({});
  });

  it('returns 400 when sellerId and sellerIds are missing', async () => {
    const res = await GET(new Request('http://localhost/api/marketplace/seller-trust'));
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toContain('Invalid sellerId');
  });

  it('returns computed scores for valid sellerIds', async () => {
    getSellerTrustScoresMock.mockResolvedValueOnce({
      GSELLER1: {
        sellerId: 'GSELLER1',
        isVerified: true,
        trustScore: 94,
        tier: 'platinum',
        survivalRatePercent: 96,
        averageAuditTurnaroundHours: 16,
        totalAudits: 8,
        approvedAudits: 8,
        totalDisputes: 0,
        openDisputes: 0,
        criteria: [],
        updatedAt: '2026-01-15T12:00:00.000Z',
      },
    });

    const res = await GET(
      new Request('http://localhost/api/marketplace/seller-trust?sellerIds=GSELLER1')
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.scores.GSELLER1.trustScore).toBe(94);
    expect(body.scores.GSELLER1.isVerified).toBe(true);
    expect(getSellerTrustScoresMock).toHaveBeenCalledWith({}, ['GSELLER1']);
  });

  it('returns 500 when the database query fails', async () => {
    getSellerTrustScoresMock.mockRejectedValueOnce(new Error('DB offline'));
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    const res = await GET(
      new Request('http://localhost/api/marketplace/seller-trust?sellerId=GSELLER1')
    );
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body.error).toContain('Unable to load seller trust score');
    errorSpy.mockRestore();
  });
});
