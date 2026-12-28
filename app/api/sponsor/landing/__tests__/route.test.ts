import { describe, it, expect, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { GET as getByWallet, POST as saveLanding } from '../route';
import { GET as getByBrand } from '../[brand]/route';
import { resetBenefactorStoreForTesting } from '@/lib/api/benefactor-landing';

describe('Benefactor Landing API Routes (/api/sponsor/landing)', () => {
  const acmeWallet = 'GACME1111111111111111111111111111111111111111111111111111111';

  beforeEach(() => {
    resetBenefactorStoreForTesting();
  });

  describe('GET /api/sponsor/landing', () => {
    it('returns 400 when wallet query parameter is missing', async () => {
      const req = new NextRequest('http://localhost:3000/api/sponsor/landing');
      const res = await getByWallet(req);
      expect(res.status).toBe(400);
    });

    it('returns 404 when wallet has no landing configuration', async () => {
      const req = new NextRequest('http://localhost:3000/api/sponsor/landing?wallet=GUNKNOWN');
      const res = await getByWallet(req);
      expect(res.status).toBe(404);
    });

    it('returns 200 and config for a registered benefactor wallet', async () => {
      const req = new NextRequest(`http://localhost:3000/api/sponsor/landing?wallet=${acmeWallet}`);
      const res = await getByWallet(req);
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.config.brandSlug).toBe('acme-corp');
    });
  });

  describe('POST /api/sponsor/landing', () => {
    it('persists updated branding and accent color', async () => {
      const req = new NextRequest('http://localhost:3000/api/sponsor/landing', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          walletAddress: acmeWallet,
          brandName: 'Acme Green Ventures',
          brandSlug: 'acme-green',
          primaryColor: '#22C55E',
          isPublished: true,
        }),
      });

      const res = await saveLanding(req);
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.success).toBe(true);
      expect(body.config.brandSlug).toBe('acme-green');
      expect(body.config.primaryColor).toBe('#22C55E');
    });

    it('returns 400 for invalid primaryColor', async () => {
      const req = new NextRequest('http://localhost:3000/api/sponsor/landing', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          walletAddress: acmeWallet,
          primaryColor: 'not-a-color',
        }),
      });

      const res = await saveLanding(req);
      expect(res.status).toBe(400);
      const body = await res.json();
      expect(body.success).toBe(false);
      expect(body.error).toMatch(/hex color/i);
    });
  });

  describe('GET /api/sponsor/landing/[brand]', () => {
    it('returns 200 with public landing page data for published brand', async () => {
      const req = new NextRequest('http://localhost:3000/api/sponsor/landing/acme-corp');
      const res = await getByBrand(req, { params: Promise.resolve({ brand: 'acme-corp' }) });
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.data.config.brandName).toBe('Acme Corp');
      expect(body.data.beneficiaries.length).toBeGreaterThan(0);
    });

    it('returns 404 for unknown brand slug', async () => {
      const req = new NextRequest('http://localhost:3000/api/sponsor/landing/unknown-brand');
      const res = await getByBrand(req, { params: Promise.resolve({ brand: 'unknown-brand' }) });
      expect(res.status).toBe(404);
    });
  });
});
