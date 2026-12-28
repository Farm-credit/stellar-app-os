import { describe, expect, it } from 'vitest';
import { GET } from './route';

const call = (qs: string) => GET(new Request(`http://localhost/api/offset-projects/search?${qs}`));

describe('GET /api/offset-projects/search', () => {
  it('returns matching projects with a total', async () => {
    const res = await call('coBenefits=biodiversity');
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.total).toBe(body.projects.length);
    expect(body.total).toBeGreaterThan(0);
  });

  it('returns 400 for invalid price filters', async () => {
    const res = await call('minPrice=abc');
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/minPrice/);
  });
});
