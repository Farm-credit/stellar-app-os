// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import { bindPolicy, getClaim, resetInsuranceStore, submitClaim } from '@/lib/insurance/store';
import { GET, PATCH } from './route';

const HOLDER = 'sponsor@example.org';
const SECRET = 'insurance-test-secret';

function seedClaim() {
  const policy = bindPolicy({
    holder: HOLDER,
    plotId: 'plot-amazon-001',
    coverageAmountUsd: 100_000,
    now: new Date('2026-05-01T12:00:00.000Z'),
  });
  return submitClaim({
    policyId: policy.id,
    holder: HOLDER,
    lossType: 'drought',
    incidentDate: '2026-06-01',
    description: 'Prolonged drought killed the newly planted seedlings in the eastern block.',
    evidence: [{ fileName: 'field-report.pdf', fileUrl: 'https://example.org/report.pdf' }],
    now: new Date('2026-07-01T12:00:00.000Z'),
  });
}

const patch = (claimId: string, body: unknown, authorization?: string) =>
  PATCH(
    new NextRequest(`http://localhost/api/insurance/claims/${claimId}`, {
      method: 'PATCH',
      headers: {
        'content-type': 'application/json',
        ...(authorization ? { authorization } : {}),
      },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ claimId }) }
  );

beforeEach(() => {
  resetInsuranceStore();
  process.env.INSURANCE_VERIFIER_SECRET = SECRET;
});

afterEach(() => {
  delete process.env.INSURANCE_VERIFIER_SECRET;
});

describe('/api/insurance/claims/:claimId (#2014)', () => {
  it('returns the current payout status', async () => {
    const claim = seedClaim();
    const response = await GET(new NextRequest('http://localhost'), {
      params: Promise.resolve({ claimId: claim.id }),
    });
    expect(response.status).toBe(200);
    expect((await response.json()).claim.status).toBe('submitted');
  });

  it('requires the verifier secret to move a claim', async () => {
    const claim = seedClaim();
    expect((await patch(claim.id, { status: 'under_review' })).status).toBe(401);
    expect((await patch(claim.id, { status: 'under_review' }, 'Bearer wrong-secret')).status).toBe(
      401
    );
    expect(getClaim(claim.id)?.status).toBe('submitted');
  });

  it('advances a claim through review to payout', async () => {
    const claim = seedClaim();
    const auth = `Bearer ${SECRET}`;

    expect((await patch(claim.id, { status: 'under_review' }, auth)).status).toBe(200);
    expect((await patch(claim.id, { status: 'approved' }, auth)).status).toBe(200);
    const paid = await patch(
      claim.id,
      { status: 'paid', reviewerNote: 'Field report verified.' },
      auth
    );
    expect(paid.status).toBe(200);
    const data = await paid.json();
    expect(data.claim.status).toBe('paid');
    expect(data.claim.payoutAmountUsd).toBe(80_000);
  });

  it('rejects invalid transitions', async () => {
    const claim = seedClaim();
    const response = await patch(claim.id, { status: 'paid' }, `Bearer ${SECRET}`);
    expect(response.status).toBe(400);
    expect((await response.json()).error).toMatch(/cannot move/i);
  });
});
