import { beforeEach, describe, expect, it } from 'vitest';

import {
  __resetMarketplaceListingsForTests,
  applyPurchaseToInventory,
} from '@/lib/api/marketplace';
import { GET as listMarketplace } from './route';
import { GET as getMarketplaceListingById } from './[id]/route';

describe('marketplace listings API', () => {
  beforeEach(() => {
    __resetMarketplaceListingsForTests();
  });

  it('returns listings with no-store headers', async () => {
    const response = await listMarketplace(
      new Request('http://localhost/api/marketplace/listings?page=1')
    );
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    const body = (await response.json()) as {
      listings: Array<{ id: string; quantity: number; totalPrice: number }>;
      pagination: { currentPage: number };
    };
    const listing = body.listings.find((item) => item.id === 'listing-001');
    expect(listing).toMatchObject({
      quantity: 50.5,
      totalPrice: 2121,
    });
    expect(body.pagination.currentPage).toBe(1);
  });

  it('returns a single listing and reflects confirmed purchase inventory', async () => {
    const before = await getMarketplaceListingById(
      new Request('http://localhost/api/marketplace/listings/listing-001'),
      { params: Promise.resolve({ id: 'listing-001' }) }
    );
    expect(before.status).toBe(200);
    const beforeBody = (await before.json()) as {
      listing: { id: string; quantity: number; totalPrice: number };
    };
    expect(beforeBody.listing).toMatchObject({ id: 'listing-001', quantity: 50.5 });

    applyPurchaseToInventory('listing-001', 2, 'c'.repeat(64));

    const after = await getMarketplaceListingById(
      new Request('http://localhost/api/marketplace/listings/listing-001'),
      { params: Promise.resolve({ id: 'listing-001' }) }
    );
    expect(after.headers.get('Cache-Control')).toBe('no-store');
    const afterBody = (await after.json()) as {
      listing: {
        quantity: number;
        totalPrice: number;
        lastPurchaseTxHash?: string;
      };
    };
    expect(afterBody.listing.quantity).toBeCloseTo(48.5);
    expect(afterBody.listing.totalPrice).toBeCloseTo(2037);
    expect(afterBody.listing.lastPurchaseTxHash).toBe('c'.repeat(64));

    const listAfter = await listMarketplace(
      new Request('http://localhost/api/marketplace/listings')
    );
    const listBody = (await listAfter.json()) as {
      listings: Array<{ id: string; quantity: number; totalPrice: number }>;
    };
    expect(listBody.listings.find((item) => item.id === 'listing-001')).toMatchObject({
      quantity: 48.5,
      totalPrice: 2037,
    });
  });

  it('returns 404 for unknown listings', async () => {
    const response = await getMarketplaceListingById(
      new Request('http://localhost/api/marketplace/listings/missing'),
      { params: Promise.resolve({ id: 'missing' }) }
    );
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: 'Marketplace listing not found.' });
  });
});
