import { describe, expect, it } from 'vitest';
import { GET, POST } from '@/app/api/farmer-income-prediction/route';

const URL = 'http://localhost:3000/api/farmer-income-prediction';

function post(body: unknown): Promise<Response> {
  return POST(
    new Request(URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
  );
}

describe('/api/farmer-income-prediction (#1359)', () => {
  it('POST predicts income from land size, location, practice and historical prices', async () => {
    const res = await post({
      landSizeHectares: 12.5,
      location: 'Nakuru, Kenya',
      practiceType: 'agroforestry',
      projectDurationYears: 10,
    });
    const data = await res.json();

    expect(res.status).toBe(200);
    expect(data.prediction.annualYieldTonnes).toBe(52.5);
    expect(data.prediction.annualIncome.expected).toBeGreaterThan(data.prediction.annualIncome.low);
    expect(data.prediction.annualIncome.high).toBeGreaterThan(
      data.prediction.annualIncome.expected
    );
    expect(data.prediction.totalIncome.expected).toBeCloseTo(
      data.prediction.annualIncome.expected * 10,
      1
    );
    expect(data.priceBasis).toMatchObject({
      currency: 'USD',
      unit: 'per tCO2e',
    });
    expect(data.priceBasis.sampleSize).toBeGreaterThan(0);
    expect(Array.isArray(data.assumptions)).toBe(true);
  });

  it('POST validates required fields and unknown practice types', async () => {
    const res = await post({ landSizeHectares: 4 });
    const data = await res.json();

    expect(res.status).toBe(400);
    expect(data.details.join('\n')).toMatch(/location/);
    expect(data.details.join('\n')).toMatch(/practiceType/);

    const unknownPractice = await post({
      landSizeHectares: 4,
      location: 'Kenya',
      practiceType: 'strip-mining',
    });
    expect(unknownPractice.status).toBe(400);
  });

  it('POST defaults project duration to 10 years', async () => {
    const res = await post({
      landSizeHectares: 2,
      location: 'Kenya',
      practiceType: 'reforestation',
    });
    const data = await res.json();

    expect(res.status).toBe(200);
    expect(data.prediction.projectDurationYears).toBe(10);
    expect(data.prediction.annualYieldTonnes).toBe(17);
  });

  it('POST rejects malformed JSON', async () => {
    const res = await POST(new Request(URL, { method: 'POST', body: '{not json' }));
    expect(res.status).toBe(400);
  });

  it('GET returns metadata and supports query-string predictions', async () => {
    const meta = await GET(new Request(URL));
    const metaData = await meta.json();
    expect(meta.status).toBe(200);
    expect(metaData.version).toBe('v1');
    expect(metaData.practiceTypes).toContain('mangrove_restoration');

    const prediction = await GET(
      new Request(
        `${URL}?landSizeHectares=3&location=Kenya&practiceType=mangrove-restoration&projectDurationYears=6`
      )
    );
    const data = await prediction.json();
    expect(prediction.status).toBe(200);
    expect(data.prediction.projectDurationYears).toBe(6);
    expect(data.prediction.annualYieldTonnes).toBe(27);
  });

  it('GET rejects invalid query-string values', async () => {
    const res = await GET(
      new Request(`${URL}?landSizeHectares=-1&location=Kenya&practiceType=agroforestry`)
    );
    expect(res.status).toBe(400);
  });
});
