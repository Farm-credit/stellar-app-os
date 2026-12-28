// @vitest-environment node
import { beforeEach, describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import { resetInsuranceStore } from '@/lib/insurance/store';
import { GET, POST } from './route';

const post = (body: unknown) =>
  new NextRequest('http://localhost/api/insurance/policies', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

beforeEach(() => {
  resetInsuranceStore();
});

describe('/api/insurance/policies (#2014)', () => {
  it('binds coverage and lists it for the policyholder', async () => {
    const bound = await POST(
      post({
        holder: 'sponsor@example.org',
        plotId: 'plot-amazon-001',
        coverageAmountUsd: 100_000,
      })
    );
    expect(bound.status).toBe(201);
    const policy = (await bound.json()).policy;
    expect(policy.id).toBe('POL-000001');
    expect(policy.reservedAmountUsd).toBe(80_000);

    const listed = await GET(
      new NextRequest('http://localhost/api/insurance/policies?holder=sponsor%40example.org')
    );
    const data = await listed.json();
    expect(data.policies).toHaveLength(1);
    expect(data.policies[0].id).toBe(policy.id);
  });

  it('rejects invalid holders and plots', async () => {
    expect(
      (
        await POST(
          post({
            holder: 'not-an-email',
            plotId: 'plot-amazon-001',
            coverageAmountUsd: 100_000,
          })
        )
      ).status
    ).toBe(400);
    expect(
      (
        await POST(
          post({
            holder: 'sponsor@example.org',
            plotId: 'missing-plot',
            coverageAmountUsd: 100_000,
          })
        )
      ).status
    ).toBe(400);
  });
});
