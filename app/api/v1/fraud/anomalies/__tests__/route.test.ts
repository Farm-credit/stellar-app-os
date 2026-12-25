import { beforeEach, describe, expect, it } from 'vitest';
import { clearInvestigationStore } from '@/lib/fraud/anomaly-model-v1';
import { GET, PATCH, POST } from '../route';

describe('/api/v1/fraud/anomalies route', () => {
  beforeEach(() => {
    clearInvestigationStore();
  });

  it('POST scans events, returns flags, and populates GET investigation queue', async () => {
    const postReq = new Request('http://localhost/api/v1/fraud/anomalies', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        events: [
          {
            id: 'evt-1',
            creditId: 'CRD-501',
            priorSales: 1,
            projectId: 'PRJ-1',
            claimedQuantity: 500,
            verifiedQuantity: 100,
          },
        ],
      }),
    });

    const postRes = await POST(postReq);
    expect(postRes.status).toBe(200);
    const postBody = await postRes.json();
    expect(postBody.summary.totalFlags).toBe(2);

    const getRes = await GET(new Request('http://localhost/api/v1/fraud/anomalies?pattern=double_selling'));
    expect(getRes.status).toBe(200);
    const getBody = await getRes.json();
    expect(getBody.total).toBe(1);
    expect(getBody.flags[0].pattern).toBe('double_selling');

    const patchRes = await PATCH(
      new Request('http://localhost/api/v1/fraud/anomalies', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          flagId: getBody.flags[0].flagId,
          status: 'confirmed_fraud',
        }),
      })
    );
    expect(patchRes.status).toBe(200);
    const patchBody = await patchRes.json();
    expect(patchBody.flag.status).toBe('confirmed_fraud');
  });

  it('returns 400 on invalid POST payload', async () => {
    const res = await POST(
      new Request('http://localhost/api/v1/fraud/anomalies', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ invalid: true }),
      })
    );
    expect(res.status).toBe(400);
  });
});
