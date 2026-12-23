import { describe, expect, it, vi } from 'vitest';
import type Stripe from 'stripe';
import { paidCycle } from './service';
import { isCadence } from './types';

vi.mock('@/lib/db/client', () => ({ getPool: vi.fn() }));

function invoice(overrides: Partial<Stripe.Invoice> = {}): Stripe.Invoice {
  return {
    id: 'in_test',
    status: 'paid',
    amount_paid: 2500,
    billing_reason: 'subscription_cycle',
    lines: {
      data: [{
        quantity: 1,
        period: { start: 1735689600, end: 1738368000 },
        pricing: { price_details: { price: 'price_month' } },
      }],
    },
    ...overrides,
  } as Stripe.Invoice;
}

describe('recurring tree plans', () => {
  it('supports exactly monthly and annual cadence', () => {
    expect(isCadence('month')).toBe(true);
    expect(isCadence('year')).toBe(true);
    expect(isCadence('week')).toBe(false);
  });

  it('extracts the funded period from a paid subscription invoice', () => {
    expect(paidCycle(invoice(), 'price_month')).toEqual({
      start: new Date('2025-01-01T00:00:00Z'),
      end: new Date('2025-02-01T00:00:00Z'),
    });
    expect(paidCycle(invoice({ billing_reason: 'subscription_create' }), 'price_month')).not.toBeNull();
  });

  it('rejects unpaid, zero-value, proration and unrelated invoices', () => {
    expect(paidCycle(invoice({ status: 'open' }), 'price_month')).toBeNull();
    expect(paidCycle(invoice({ amount_paid: 0 }), 'price_month')).toBeNull();
    expect(paidCycle(invoice({ billing_reason: 'subscription_update' }), 'price_month')).toBeNull();
    expect(paidCycle(invoice(), 'price_year')).toBeNull();
  });
});
