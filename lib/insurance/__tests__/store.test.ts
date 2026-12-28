import { beforeEach, describe, expect, it } from 'vitest';
import {
  bindPolicy,
  fundPool,
  getClaim,
  getPolicy,
  getPoolMetrics,
  listClaims,
  listPolicies,
  resetInsuranceStore,
  submitClaim,
  updateClaimStatus,
} from '../store';

const HOLDER = 'sponsor@example.org';
const PLOT = 'plot-amazon-001';
const NOW = new Date('2026-05-01T12:00:00.000Z');

const claimInput = (policyId: string, overrides: Record<string, unknown> = {}) => ({
  policyId,
  holder: HOLDER,
  lossType: 'drought' as const,
  incidentDate: '2026-06-01',
  description: 'Prolonged drought killed the newly planted seedlings in the eastern block.',
  evidence: [{ fileName: 'field-report.pdf', fileUrl: 'https://example.org/field-report.pdf' }],
  now: new Date('2026-07-01T12:00:00.000Z'),
  ...overrides,
});

beforeEach(() => {
  resetInsuranceStore();
});

describe('carbon insurance store (#2014)', () => {
  it('starts with a fully backed, unused pool', () => {
    const pool = getPoolMetrics(NOW);
    expect(pool.totalCapitalUsd).toBe(2_000_000);
    expect(pool.reservedUsd).toBe(0);
    expect(pool.availableUsd).toBe(2_000_000);
    expect(pool.utilizationRatio).toBe(0);
    expect(pool.reserveBackingPercent).toBe(100);
    expect(pool.healthy).toBe(true);
  });

  it('binds a policy and reserves the guaranteed payout', () => {
    const policy = bindPolicy({
      holder: HOLDER,
      plotId: PLOT,
      coverageAmountUsd: 100_000,
      now: NOW,
    });

    expect(policy.id).toBe('POL-000001');
    expect(policy.premiumPaidUsd).toBe(5_000);
    expect(policy.guaranteedPayoutUsd).toBe(80_000);
    expect(policy.status).toBe('active');
    expect(policy.expiresAt).toBe('2027-05-01T12:00:00.000Z');

    const pool = getPoolMetrics(NOW);
    expect(pool.totalCapitalUsd).toBe(2_005_000);
    expect(pool.reservedUsd).toBe(80_000);
    expect(pool.availableUsd).toBe(1_925_000);
    expect(pool.outstandingCoverageUsd).toBe(100_000);
    expect(pool.activePolicies).toBe(1);
    expect(pool.reserveBackingRatio).toBe(25.0625);
    expect(listPolicies(HOLDER)).toHaveLength(1);
  });

  it('rejects duplicate active policies for the same holder and plot', () => {
    bindPolicy({ holder: HOLDER, plotId: PLOT, coverageAmountUsd: 100_000, now: NOW });
    expect(() =>
      bindPolicy({ holder: HOLDER, plotId: PLOT, coverageAmountUsd: 50_000, now: NOW })
    ).toThrow(/already covers/i);
  });

  it('rejects binding when the pool cannot reserve the guarantee', () => {
    bindPolicy({ holder: 'a@example.org', plotId: PLOT, coverageAmountUsd: 900_000, now: NOW });
    bindPolicy({ holder: 'b@example.org', plotId: PLOT, coverageAmountUsd: 900_000, now: NOW });
    expect(() =>
      bindPolicy({ holder: 'c@example.org', plotId: PLOT, coverageAmountUsd: 900_000, now: NOW })
    ).toThrow(/reserve is short/i);
  });

  it('accepts underwriter top-ups', () => {
    const pool = fundPool(250_000, NOW);
    expect(pool.totalCapitalUsd).toBe(2_250_000);
    expect(pool.availableUsd).toBe(2_250_000);
    expect(() => fundPool(0, NOW)).toThrow(/greater than zero/i);
  });

  it('files a documented claim and tracks it to payout', () => {
    const policy = bindPolicy({
      holder: HOLDER,
      plotId: PLOT,
      coverageAmountUsd: 100_000,
      now: NOW,
    });

    const claim = submitClaim(claimInput(policy.id));
    expect(claim.id).toBe('CLM-000001');
    expect(claim.status).toBe('submitted');
    expect(claim.evidence).toHaveLength(1);
    expect(claim.evidence[0].fileName).toBe('field-report.pdf');
    expect(getClaim(claim.id)?.status).toBe('submitted');
    expect(getPoolMetrics(NOW).openClaims).toBe(1);

    updateClaimStatus(claim.id, 'under_review', { now: new Date('2026-07-02T12:00:00.000Z') });
    updateClaimStatus(claim.id, 'approved', { now: new Date('2026-07-03T12:00:00.000Z') });
    const paid = updateClaimStatus(claim.id, 'paid', {
      reviewerNote: 'Field report verified.',
      now: new Date('2026-07-04T12:00:00.000Z'),
    });

    expect(paid.status).toBe('paid');
    expect(paid.payoutAmountUsd).toBe(80_000);
    expect(paid.reviewerNote).toBe('Field report verified.');
    expect(getPolicy(policy.id, new Date('2026-07-04T12:00:00.000Z'))?.status).toBe('claimed');

    const pool = getPoolMetrics(new Date('2026-07-04T12:00:00.000Z'));
    expect(pool.reservedUsd).toBe(0);
    expect(pool.totalCapitalUsd).toBe(1_925_000);
    expect(pool.paidClaims).toBe(1);
    expect(listClaims({ holder: HOLDER })).toHaveLength(1);
  });

  it('rejects a claim without evidence', () => {
    const policy = bindPolicy({
      holder: HOLDER,
      plotId: PLOT,
      coverageAmountUsd: 100_000,
      now: NOW,
    });
    expect(() => submitClaim(claimInput(policy.id, { evidence: [] }))).toThrow(
      /at least one supporting document/i
    );
  });

  it('rejects claims from anyone other than the policyholder', () => {
    const policy = bindPolicy({
      holder: HOLDER,
      plotId: PLOT,
      coverageAmountUsd: 100_000,
      now: NOW,
    });
    expect(() => submitClaim(claimInput(policy.id, { holder: 'other@example.org' }))).toThrow(
      /only the policyholder/i
    );
  });

  it('rejects claims for losses before the policy was purchased or in the future', () => {
    const policy = bindPolicy({
      holder: HOLDER,
      plotId: PLOT,
      coverageAmountUsd: 100_000,
      now: NOW,
    });
    expect(() => submitClaim(claimInput(policy.id, { incidentDate: '2026-04-01' }))).toThrow(
      /before the policy was purchased/i
    );
    expect(() => submitClaim(claimInput(policy.id, { incidentDate: '2026-08-01' }))).toThrow(
      /cannot be in the future/i
    );
  });

  it('prevents a second open claim for the same policy', () => {
    const policy = bindPolicy({
      holder: HOLDER,
      plotId: PLOT,
      coverageAmountUsd: 100_000,
      now: NOW,
    });
    submitClaim(claimInput(policy.id));
    expect(() => submitClaim(claimInput(policy.id))).toThrow(/open claim already exists/i);
  });

  it('expires policies after one year', () => {
    const policy = bindPolicy({
      holder: HOLDER,
      plotId: PLOT,
      coverageAmountUsd: 100_000,
      now: NOW,
    });
    const afterTerm = new Date('2027-05-02T12:00:00.000Z');
    expect(getPolicy(policy.id, afterTerm)?.status).toBe('expired');
    expect(() =>
      submitClaim(
        claimInput(policy.id, {
          incidentDate: '2027-05-01',
          now: afterTerm,
        })
      )
    ).toThrow(/not active/i);
  });

  it('enforces the claim status state machine', () => {
    const policy = bindPolicy({
      holder: HOLDER,
      plotId: PLOT,
      coverageAmountUsd: 100_000,
      now: NOW,
    });
    const claim = submitClaim(claimInput(policy.id));
    expect(() => updateClaimStatus(claim.id, 'paid')).toThrow(/cannot move/i);
    expect(() => updateClaimStatus('CLM-999999', 'under_review')).toThrow(/not found/i);
  });
});
