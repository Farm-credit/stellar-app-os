// @vitest-environment node
import { beforeEach, describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import { resetInsuranceStore } from '@/lib/insurance/store';
import { GET, POST } from './route';

beforeEach(() => {
  resetInsuranceStore();
});

describe('/api/insurance/pool (#2014)', () => {
  it('reports utilization and reserve backing', async () => {
    const response = GET();
    expect(response.status).toBe(200);
    const data = await response.json();
    expect(data.pool.totalCapitalUsd).toBe(2_000_000);
    expect(data.pool.utilizationRatio).toBe(0);
    expect(data.pool.reserveBackingPercent).toBe(100);
  });

  it('accepts underwriter top-ups and rejects invalid amounts', async () => {
    const funded = await POST(
      new NextRequest('http://localhost/api/insurance/pool', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ amountUsd: 250_000 }),
      })
    );
    expect(funded.status).toBe(201);
    expect((await funded.json()).pool.totalCapitalUsd).toBe(2_250_000);

    const rejected = await POST(
      new NextRequest('http://localhost/api/insurance/pool', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ amountUsd: -1 }),
      })
    );
    expect(rejected.status).toBe(400);
  });
});
