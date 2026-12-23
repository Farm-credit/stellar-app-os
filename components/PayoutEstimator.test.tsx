import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import PayoutEstimator from './PayoutEstimator';
import { FALLBACK_PAYOUT_RATES } from '@/lib/currency/payout-estimator';

const liveRates = vi.fn(() =>
  Promise.resolve({
    rates: { NGN: 1600, KES: 130 },
    source: 'live' as const,
  })
);

describe('PayoutEstimator', () => {
  it('shows a loading state, then the NGN estimate at the live rate', async () => {
    render(<PayoutEstimator initialCredits={50} fetchRates={liveRates} />);

    expect(screen.getByRole('status')).toHaveTextContent(/loading exchange rates/i);
    expect(await screen.findByText(/80,000\.00/)).toBeInTheDocument();
    expect(screen.getByText(/live reference rate/i)).toBeInTheDocument();
  });

  it('recomputes for KES when the currency changes', async () => {
    render(<PayoutEstimator initialCredits={50} fetchRates={liveRates} />);
    await screen.findByText(/80,000\.00/);

    fireEvent.change(screen.getByLabelText(/currency/i), { target: { value: 'KES' } });

    expect(await screen.findByText(/6,500\.00/)).toBeInTheDocument();
  });

  it('falls back with a visible warning when rates fail to load', async () => {
    const failing = vi.fn(() => Promise.reject(new Error('offline')));
    render(<PayoutEstimator initialCredits={10} fetchRates={failing} />);

    expect(await screen.findByRole('alert')).toHaveTextContent(/fallback rates/i);
    const expected = (10 * FALLBACK_PAYOUT_RATES.NGN).toLocaleString('en-NG', {
      minimumFractionDigits: 2,
    });
    expect(screen.getByText(new RegExp(expected.replace(/,/g, ',')))).toBeInTheDocument();
  });

  it('validates the credit amount and shows the empty state at zero', async () => {
    render(<PayoutEstimator initialCredits={0} fetchRates={liveRates} />);
    expect(await screen.findByText(/enter your earned credits/i)).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/reward credits/i), {
      target: { value: '-5' },
    });
    expect(screen.getByRole('alert')).toHaveTextContent(/0 or more/i);
  });
});
