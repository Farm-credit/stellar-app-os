// @vitest-environment node
import { beforeEach, describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import { bindPolicy, resetInsuranceStore } from '@/lib/insurance/store';
import { GET, POST } from './route';

const HOLDER = 'sponsor@example.org';

const post = (body: unknown) =>
  new NextRequest('http://localhost/api/insurance/claims', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

beforeEach(() => {
  resetInsuranceStore();
});

describe('/api/insurance/claims (#2014)', () => {
  it('accepts a documented claim and returns it for tracking', async () => {
    const policy = bindPolicy({
      holder: HOLDER,
      plotId: 'plot-amazon-001',
      coverageAmountUsd: 100_000,
      now: new Date('2026-05-01T12:00:00.000Z'),
    });

    const response = await POST(
      post({
        policyId: policy.id,
        holder: HOLDER,
        lossType: 'drought',
        incidentDate: '2026-06-01',
        description: 'Prolonged drought killed the newly planted seedlings in the eastern block.',
        evidence: [
          { fileName: 'field-report.pdf', fileUrl: 'https://example.org/field-report.pdf' },
        ],
      })
    );
    expect(response.status).toBe(201);
    const claim = (await response.json()).claim;
    expect(claim.status).toBe('submitted');
    expect(claim.policyId).toBe(policy.id);

    const listed = await GET(
      new NextRequest('http://localhost/api/insurance/claims?holder=sponsor%40example.org')
    );
    const data = await listed.json();
    expect(data.claims).toHaveLength(1);
    expect(data.claims[0].id).toBe(claim.id);
  });

  it('rejects a claim without evidence', async () => {
    const policy = bindPolicy({
      holder: HOLDER,
      plotId: 'plot-amazon-001',
      coverageAmountUsd: 100_000,
      now: new Date('2026-05-01T12:00:00.000Z'),
    });

    const response = await POST(
      post({
        policyId: policy.id,
        holder: HOLDER,
        lossType: 'fire',
        incidentDate: '2026-06-01',
        description: 'Fire crossed the eastern firebreak and damaged the planted block.',
        evidence: [],
      })
    );
    expect(response.status).toBe(400);
    expect((await response.json()).error).toMatch(/supporting document/i);
  });
});
