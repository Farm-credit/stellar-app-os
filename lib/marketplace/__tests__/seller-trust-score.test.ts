import { describe, expect, it, vi } from 'vitest';
import type { Pool } from 'pg';
import {
  computeSellerTrustScore,
  getSellerTrustScores,
} from '@/lib/marketplace/seller-trust-score';

describe('computeSellerTrustScore', () => {
  const fixedNow = new Date('2026-01-15T12:00:00.000Z');

  it('computes a platinum verified score for high survival, fast audit turnaround, and zero disputes', () => {
    const result = computeSellerTrustScore(
      {
        sellerId: 'GSELLER1',
        kycVerified: true,
        totalTrees: 100,
        survivingTrees: 96,
        totalAudits: 12,
        approvedAudits: 12,
        overturnedAudits: 0,
        averageAuditTurnaroundSeconds: 18 * 3600,
        totalDisputes: 0,
        openDisputes: 0,
        escalatedDisputes: 0,
        resolvedDisputes: 0,
      },
      fixedNow
    );

    expect(result.isVerified).toBe(true);
    expect(result.tier).toBe('platinum');
    expect(result.trustScore).toBeGreaterThanOrEqual(95);
    expect(result.survivalRatePercent).toBe(96);
    expect(result.averageAuditTurnaroundHours).toBe(18);
    expect(result.criteria.every((c) => c.passed)).toBe(true);
    expect(result.updatedAt).toBe(fixedNow.toISOString());
  });

  it('penalizes disputes, overturned audits, and slow audit turnaround', () => {
    const result = computeSellerTrustScore(
      {
        sellerId: 'GSELLER2',
        kycVerified: true,
        totalTrees: 50,
        survivingTrees: 30,
        totalAudits: 10,
        approvedAudits: 6,
        overturnedAudits: 2,
        averageAuditTurnaroundSeconds: 120 * 3600,
        totalDisputes: 3,
        openDisputes: 1,
        escalatedDisputes: 1,
        resolvedDisputes: 1,
      },
      fixedNow
    );

    expect(result.isVerified).toBe(false);
    expect(result.tier).toBe('standard');
    expect(result.trustScore).toBeLessThan(60);
    expect(result.criteria.find((c) => c.key === 'dispute_history')?.passed).toBe(false);
    expect(result.criteria.find((c) => c.key === 'audit_turnaround')?.passed).toBe(false);
  });

  it('falls back to audit approval rate when no tree records exist', () => {
    const result = computeSellerTrustScore(
      {
        sellerId: 'GSELLER3',
        kycVerified: false,
        totalTrees: 0,
        survivingTrees: 0,
        totalAudits: 4,
        approvedAudits: 4,
        overturnedAudits: 0,
        averageAuditTurnaroundSeconds: 20 * 3600,
        totalDisputes: 0,
        openDisputes: 0,
        escalatedDisputes: 0,
        resolvedDisputes: 0,
      },
      fixedNow
    );

    expect(result.isVerified).toBe(true);
    expect(result.survivalRatePercent).toBe(100);
    expect(result.trustScore).toBe(100);
  });

  it('throws a Zod error when sellerId is empty', () => {
    expect(() =>
      computeSellerTrustScore({
        sellerId: '',
      })
    ).toThrow();
  });
});

describe('getSellerTrustScores', () => {
  it('queries verifier_audits and disputes and updates score when live records change', async () => {
    const queryMock = vi
      .fn()
      .mockResolvedValueOnce({
        rows: [
          {
            seller_key: 'GSELLER1',
            kyc_status: 'verified',
            total_trees: '100',
            surviving_trees: '95',
            total_audits: '10',
            approved_audits: '10',
            overturned_audits: '0',
            average_turnaround_seconds: '43200',
            total_disputes: '0',
            open_disputes: '0',
            escalated_disputes: '0',
            resolved_disputes: '0',
          },
        ],
      })
      .mockResolvedValueOnce({
        rows: [
          {
            seller_key: 'GSELLER1',
            kyc_status: 'verified',
            total_trees: '100',
            surviving_trees: '95',
            total_audits: '11',
            approved_audits: '10',
            overturned_audits: '1',
            average_turnaround_seconds: '86400',
            total_disputes: '2',
            open_disputes: '1',
            escalated_disputes: '0',
            resolved_disputes: '1',
          },
        ],
      });

    const pool = { query: queryMock } as unknown as Pool;

    const initial = await getSellerTrustScores(pool, ['GSELLER1']);
    const updated = await getSellerTrustScores(pool, ['GSELLER1']);

    expect(queryMock).toHaveBeenCalledTimes(2);
    expect(queryMock.mock.calls[0][0]).toContain('FROM verifier_audits');
    expect(queryMock.mock.calls[0][0]).toContain('LEFT JOIN disputes');
    expect(initial.GSELLER1.trustScore).toBeGreaterThan(updated.GSELLER1.trustScore);
    expect(updated.GSELLER1.totalDisputes).toBe(2);
    expect(updated.GSELLER1.openDisputes).toBe(1);
  });

  it('rejects empty sellerIds list', async () => {
    const pool = { query: vi.fn() } as unknown as Pool;
    await expect(getSellerTrustScores(pool, [])).rejects.toThrow();
  });
});
