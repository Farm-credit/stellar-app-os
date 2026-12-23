import { describe, expect, it } from 'vitest';
import {
  applyAnchorStatusToMatchingPayout,
  escalateFarmerPayout,
  getFarmerPayoutByAnchorTransactionId,
  registerAnchorOffRampPayout,
  getFarmerPayoutTracker,
  getPayoutSupportActions,
  processFarmerPayout,
  updateFarmerPayoutStatus,
  retryFarmerPayout,
  type InitiatePayoutRequest,
} from '../paymentProcessing';

function createBankPayout(farmerId: string, currency: 'NGN' | 'KES' | 'GHS' = 'NGN') {
  const req: InitiatePayoutRequest = {
    farmerId,
    farmerName: 'Offramp Farmer',
    sourceCurrency: 'USDC',
    sourceAmount: 100,
    targetCurrency: currency,
    destination: {
      channel: 'bank_transfer',
      bank: {
        rail: currency === 'KES' ? 'swift' : 'nuban',
        accountHolderName: 'Offramp Farmer',
        accountNumber: '0123456789',
        bankName: 'Local Bank',
        bankCode: '044',
        country: currency === 'KES' ? 'Kenya' : currency === 'GHS' ? 'Ghana' : 'Nigeria',
      },
    },
  };
  return processFarmerPayout(req);
}

describe('off-ramp status tracker integration', () => {
  it('returns a tracker for NGN, KES and GHS payouts', () => {
    for (const currency of ['NGN', 'KES', 'GHS'] as const) {
      const payout = createBankPayout(`farmer-track-${currency}`, currency);
      const result = getFarmerPayoutTracker(payout.id);
      expect(result).toBeDefined();
      expect(result?.tracker.currency).toBe(currency);
      expect(result?.tracker.status).toBe('settled');
    }
  });

  it('moves a payout through pending KYC, processing and settled stages', () => {
    const payout = createBankPayout('farmer-stages');
    updateFarmerPayoutStatus(payout.id, 'pending_kyc', { message: 'Verify identity' });
    let tracker = getFarmerPayoutTracker(payout.id)?.tracker;
    expect(tracker?.status).toBe('pending_kyc');
    expect(tracker?.steps.find((s) => s.key === 'kyc')?.state).toBe('active');

    updateFarmerPayoutStatus(payout.id, 'processing', { message: 'Sending bank transfer' });
    tracker = getFarmerPayoutTracker(payout.id)?.tracker;
    expect(tracker?.status).toBe('processing');

    updateFarmerPayoutStatus(payout.id, 'settled', { message: 'Credited' });
    tracker = getFarmerPayoutTracker(payout.id)?.tracker;
    expect(tracker?.status).toBe('settled');
    expect(tracker?.steps.every((s) => s.state === 'complete')).toBe(true);
  });

  it('exposes retry and escalation actions for a failed off-ramp', () => {
    const payout = createBankPayout('farmer-failed');
    updateFarmerPayoutStatus(payout.id, 'failed', { message: 'Bank rejected transfer' });

    const result = getFarmerPayoutTracker(payout.id);
    expect(result?.tracker.canRetry).toBe(true);
    expect(result?.tracker.canEscalate).toBe(true);
    expect(result?.tracker.actions.map((a) => a.type)).toEqual(['retry', 'support']);
    expect(getPayoutSupportActions(payout.id)).toMatchObject({
      canRetry: true,
      canEscalate: true,
      retryCount: 0,
      escalated: false,
    });
  });

  it('retries a failed payout and increments retryCount', () => {
    const payout = createBankPayout('farmer-retry');
    updateFarmerPayoutStatus(payout.id, 'failed', { message: 'Timeout' });

    const retried = retryFarmerPayout(payout.id);
    expect(retried.status).toBe('processing');
    expect(retried.offrampStatus).toBe('processing');
    expect(retried.retryCount).toBe(1);
    expect(retried.errorMessage).toBeUndefined();

    expect(() => retryFarmerPayout(payout.id)).toThrow('Only failed payouts');
  });

  it('escalates failed and refunded payouts but rejects settled ones', () => {
    const failed = createBankPayout('farmer-escalate-failed');
    updateFarmerPayoutStatus(failed.id, 'failed', { message: 'Bank error' });
    const escalated = escalateFarmerPayout(failed.id, 'Farmer called support');
    expect(escalated.escalated).toBe(true);
    expect(escalated.escalationNote).toBe('Farmer called support');

    const refunded = createBankPayout('farmer-escalate-refunded', 'GHS');
    updateFarmerPayoutStatus(refunded.id, 'refunded', { message: 'Refunded' });
    expect(escalateFarmerPayout(refunded.id).escalated).toBe(true);

    const settled = createBankPayout('farmer-settled');
    expect(() => escalateFarmerPayout(settled.id)).toThrow('cannot be escalated');
  });

  it('throws for unknown payout ids', () => {
    expect(getFarmerPayoutTracker('missing-id')).toBeUndefined();
    expect(() => retryFarmerPayout('missing-id')).toThrow('not found');
    expect(() => escalateFarmerPayout('missing-id')).toThrow('not found');
    expect(getPayoutSupportActions('missing-id')).toBeNull();
  });

  it('registers an anchor off-ramp payout and applies callback status by anchor transaction id', () => {
    const record = registerAnchorOffRampPayout({
      payoutId: 'payout-anchor-1',
      farmerId: 'farmer-anchor',
      farmerName: 'Anchor Farmer',
      sourceAmount: 25,
      targetCurrency: 'KES',
      destination: {
        channel: 'payment_app',
        paymentApp: {
          provider: 'm_pesa',
          accountIdentifier: '+254700000001',
          recipientName: 'Anchor Farmer',
        },
      },
      anchorTransactionId: 'anchor-tx-kenya-1',
      initialStatus: 'pending_kyc',
      statusMessage: 'Waiting for KYC',
    });

    expect(record.anchorTransactionId).toBe('anchor-tx-kenya-1');
    expect(getFarmerPayoutByAnchorTransactionId('anchor-tx-kenya-1')?.id).toBe('payout-anchor-1');

    const updated = applyAnchorStatusToMatchingPayout('anchor-tx-kenya-1', 'settled', {
      message: 'M-Pesa delivered',
      rawStatus: 'completed',
      externalTransactionId: 'mpesa-ref-1',
    });

    expect(updated?.status).toBe('completed');
    expect(updated?.offrampStatus).toBe('settled');
    expect(getFarmerPayoutTracker('payout-anchor-1')?.tracker.status).toBe('settled');
  });

  it('ignores anchor callback sync when no matching in-memory payout exists', () => {
    expect(
      applyAnchorStatusToMatchingPayout('missing-anchor-tx', 'failed', { message: 'nope' })
    ).toBeUndefined();
  });
});


