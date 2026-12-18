import { describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

vi.mock('next/og', () => ({
  ImageResponse: class MockImageResponse extends Response {
    constructor(_element: unknown, init?: { width?: number; height?: number }) {
      super('mock-png-bytes', {
        status: 200,
        headers: {
          'content-type': 'image/png',
          'x-image-width': String(init?.width ?? 1200),
          'x-image-height': String(init?.height ?? 630),
        },
      });
    }
  },
}));

import { buildAnnualImpactImageUrl } from '@/lib/sponsorship/annual-impact-image';
import { GET } from './route';

const PARAMS = {
  name: 'Alice Johnson',
  year: 2026,
  trees: 3,
  co2Kg: 120,
  species: 2,
  milestones: 4,
};

describe('GET /api/sponsors/annual-impact/image (Issue #1712)', () => {
  it('renders a 1200x630 PNG for a signed request', async () => {
    const url = buildAnnualImpactImageUrl('http://localhost:3000', PARAMS)!;
    const response = await GET(new NextRequest(url));
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('image/png');
    expect(response.headers.get('x-image-width')).toBe('1200');
  });

  it('returns 403 for a tampered request', async () => {
    const url = new URL(buildAnnualImpactImageUrl('http://localhost:3000', PARAMS)!);
    url.searchParams.set('co2', '999999');
    const response = await GET(new NextRequest(url));
    expect(response.status).toBe(403);
  });
});
