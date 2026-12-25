import { describe, expect, it } from 'vitest';
import { GET, POST } from '@/app/api/price-forecast/route';

const URL = 'http://localhost:3000/api/price-forecast';

function post(body: unknown): Promise<Response> {
  return POST(
    new Request(URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
  );
}

describe('/api/price-forecast farmer income prediction mode (#1359)', () => {
  it('GET exposes self-describing income prediction metadata', async () => {
    const res = GET();
    const data = await res.json();

    expect(res.status).toBe(200);
    expect(data.incomePrediction.version).toBe('v1');
    expect(data.incomePrediction.inputs.required).toEqual([
      'landSizeHectares',
      'location',
      'practiceType',
    ]);
    expect(data.incomePrediction.practiceTypes).toContain('agroforestry');
    expect(data.incomePrediction.yieldPerHectare.agroforestry).toBe(4.2);
  });

  it('POST returns annual and total income ranges with a historical price basis', async () => {
    const res = await post({
      landSizeHectares: 10,
      location: 'Nakuru, Kenya',
      practiceType: 'agroforestry',
      projectDurationYears: 10,
    });
    const data = await res.json();

    expect(res.status).toBe(200);
    expect(data.prediction.annualYieldTonnes).toBe(42);
    expect(data.prediction.projectDurationYears).toBe(10);
    expect(data.prediction.currency).toBe('USD');
    expect(data.prediction.annualIncome.low).toBeLessThanOrEqual(
      data.prediction.annualIncome.expected
    );
    expect(data.prediction.annualIncome.expected).toBeLessThanOrEqual(
      data.prediction.annualIncome.high
    );
    expect(data.prediction.totalIncome.expected).toBeCloseTo(
      data.prediction.annualIncome.expected * 10,
      1
    );
    expect(data.priceBasis.sampleSize).toBeGreaterThan(0);
    expect(data.priceBasis.averagePrice).toBeGreaterThan(0);
    expect(data.priceBasis.volatility).toBeGreaterThanOrEqual(0);
    expect(data.assumptions.length).toBeGreaterThan(0);
  });

  it('POST accepts hyphenated practice names and durationYears alias', async () => {
    const res = await post({
      landSizeHectares: 5,
      location: 'Coastal Kenya',
      practiceType: 'mangrove-restoration',
      durationYears: 5,
    });
    const data = await res.json();

    expect(res.status).toBe(200);
    expect(data.prediction.projectDurationYears).toBe(5);
    expect(data.prediction.annualYieldTonnes).toBe(45);
  });

  it('POST rejects missing, zero, or unknown inputs with field details', async () => {
    const missing = await post({});
    expect(missing.status).toBe(400);

    const invalid = await post({
      landSizeHectares: 0,
      location: '   ',
      practiceType: 'strip-mining',
      projectDurationYears: -1,
    });
    const data = await invalid.json();

    expect(invalid.status).toBe(400);
    expect(data.error).toBe('Invalid income prediction request');
    expect(data.details.join('\n')).toMatch(/landSizeHectares/);
    expect(data.details.join('\n')).toMatch(/location/);
    expect(data.details.join('\n')).toMatch(/practiceType/);
    expect(data.details.join('\n')).toMatch(/projectDurationYears/);
  });

  it('POST rejects malformed JSON and non-object bodies', async () => {
    const malformed = await POST(new Request(URL, { method: 'POST', body: '{not json' }));
    expect(malformed.status).toBe(400);

    const arrayBody = await post([1, 2, 3]);
    expect(arrayBody.status).toBe(400);
  });

  it('POST still supports carbon price forecasting mode', async () => {
    const res = await post({
      currentPrice: 42.5,
      supplyGrowthPercent: 4,
      demandGrowthPercent: 9,
      policyMomentum: 0.35,
      seasonalIndex: 0.1,
      horizonMonths: 6,
    });
    const data = await res.json();

    expect(res.status).toBe(200);
    expect(data.forecast).toBeDefined();
  });
});
