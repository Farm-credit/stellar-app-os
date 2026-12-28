import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { SellerTrustBadge } from '@/components/molecules/SellerTrustBadge';
import { computeSellerTrustScore } from '@/lib/marketplace/seller-trust-score';
import { clearSellerTrustScoreCache } from '@/lib/hooks/useSellerTrustScore';

describe('SellerTrustBadge', () => {
  beforeEach(() => {
    clearSellerTrustScoreCache();
    vi.restoreAllMocks();
  });

  it('renders a distinct verified seller badge with accessible aria-label and keyboard-focusable tooltip breakdown', () => {
    const score = computeSellerTrustScore({
      sellerId: 'GVERIFIED1',
      kycVerified: true,
      totalTrees: 100,
      survivingTrees: 95,
      totalAudits: 10,
      approvedAudits: 10,
      overturnedAudits: 0,
      averageAuditTurnaroundSeconds: 18 * 3600,
      totalDisputes: 0,
      openDisputes: 0,
      escalatedDisputes: 0,
      resolvedDisputes: 0,
    });

    render(<SellerTrustBadge sellerName="Green Canopy Co-op" trustScore={score} />);

    const trigger = screen.getByRole('button', {
      name: /Green Canopy Co-op: Verified Seller, Trust Score \d+ out of 100/i,
    });

    expect(trigger).toBeInTheDocument();
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();

    // Keyboard focus opens the tooltip breakdown
    fireEvent.focus(trigger);
    expect(trigger).toHaveAttribute('aria-expanded', 'true');

    const tooltip = screen.getByRole('tooltip');
    expect(tooltip).toBeInTheDocument();
    expect(tooltip).toHaveTextContent('Tree Survival Rate');
    expect(tooltip).toHaveTextContent('95%');
    expect(tooltip).toHaveTextContent('Audit Turnaround');
    expect(tooltip).toHaveTextContent('18h avg');
    expect(tooltip).toHaveTextContent('Dispute History');
    expect(tooltip).toHaveTextContent('0 disputes');

    // Escape closes the tooltip
    fireEvent.keyDown(trigger, { key: 'Escape' });
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
  });

  it('renders unverified state when seller fails verification criteria', () => {
    const score = computeSellerTrustScore({
      sellerId: 'GUNVERIFIED1',
      kycVerified: false,
      totalTrees: 20,
      survivingTrees: 10,
      totalAudits: 2,
      approvedAudits: 0,
      overturnedAudits: 1,
      averageAuditTurnaroundSeconds: 200 * 3600,
      totalDisputes: 3,
      openDisputes: 2,
      escalatedDisputes: 1,
      resolvedDisputes: 0,
    });

    render(<SellerTrustBadge sellerName="Pending Farm" trustScore={score} />);

    const trigger = screen.getByRole('button', {
      name: /Pending Farm: Unverified Seller, Trust Score/i,
    });
    expect(trigger).toBeInTheDocument();

    fireEvent.click(trigger);
    const tooltip = screen.getByRole('tooltip');
    expect(tooltip).toHaveTextContent('2 open / 3 total');
  });

  it('fetches live trust score from /api/marketplace/seller-trust when only sellerId is provided', async () => {
    const liveScore = computeSellerTrustScore({
      sellerId: 'GLIVE1',
      kycVerified: true,
      totalTrees: 50,
      survivingTrees: 48,
      totalAudits: 5,
      approvedAudits: 5,
      averageAuditTurnaroundSeconds: 24 * 3600,
    });

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValueOnce({
        ok: true,
        json: async () => ({ scores: { GLIVE1: liveScore } }),
      })
    );

    render(<SellerTrustBadge sellerId="GLIVE1" sellerName="Live Seller" />);

    await waitFor(() => {
      expect(
        screen.getByRole('button', { name: /Live Seller: Verified Seller/i })
      ).toBeInTheDocument();
    });
  });
});
