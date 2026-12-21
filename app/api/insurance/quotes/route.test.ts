// @vitest-environment node
import { beforeEach, describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import { resetInsuranceStore } from '@/lib/insurance/store';
import { POST } from './route';

const post = (body: unknown) =>
  new NextRequest('http://localhost/api/insurance/quotes', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

beforeEach(() => {
  resetInsuranceStore();
});

describe('POST /api/insurance/quotes (#2014)', () => {
  it('returns the premium and reserved payout', async () => {
    const response = await POST(post({ plotId: 'plot-amazon-001', coverageAmountUsd: 100_000 }));
    expect(response.status).toBe(200);
    const data = await response.json();
    expect(data.quote.premiumAmountUsd).toBe(5_000);
    expect(data.quote.guaranteedPayoutUsd).toBe(80_000);
    expect(data.quote.canBind).toBe(true);
  });

  it('rejects missing plot ids and coverage above the underwriting limit', async () => {
    expect((await POST(post({ coverageAmountUsd: 100_000 }))).status).toBe(400);
    const response = await POST(post({ plotId: 'plot-amazon-001', coverageAmountUsd: 5_000_000 }));
    expect(response.status).toBe(400);
    expect((await response.json()).error).toMatch(/cannot exceed/i);
  });
});
