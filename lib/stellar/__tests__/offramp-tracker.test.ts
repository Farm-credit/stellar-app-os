import { describe, expect, it } from 'vitest';
import {
  buildOffRampTracker,
  buildTrackerFromAnchorStatus,
  isTerminalOffRampStatus,
  normalizeAnchorStatus,
} from '../offramp-tracker';

describe('normalizeAnchorStatus', () => {
  it('maps SEP-24/SEP-31 in-flight statuses to tracker stages', () => {
    expect(normalizeAnchorStatus('pending_user_transfer_start')).toBe('pending_transfer');
    expect(normalizeAnchorStatus('pending_sender')).toBe('pending_transfer');
    expect(normalizeAnchorStatus('pending_anchor')).toBe('processing');
    expect(normalizeAnchorStatus('pending_external')).toBe('processing');
    expect(normalizeAnchorStatus('pending_kyc')).toBe('pending_kyc');
    expect(normalizeAnchorStatus('pending_trust')).toBe('pending_kyc');
  });

  it('maps terminal statuses', () => {
    expect(normalizeAnchorStatus('completed')).toBe('settled');
    expect(normalizeAnchorStatus('refunded')).toBe('refunded');
    expect(normalizeAnchorStatus('error')).toBe('failed');
    expect(normalizeAnchorStatus('expired')).toBe('failed');
    expect(normalizeAnchorStatus('no_market')).toBe('failed');
    expect(normalizeAnchorStatus('too_small')).toBe('failed');
  });

  it('is case-insensitive and defaults unknown statuses to processing', () => {
    expect(normalizeAnchorStatus('COMPLETED')).toBe('settled');
    expect(normalizeAnchorStatus('some_new_status')).toBe('processing');
  });
});

describe('buildOffRampTracker', () => {
  it('marks KYC active while pending KYC', () => {
    const tracker = buildOffRampTracker('pending_kyc', { currency: 'KES' });
    expect(tracker.status).toBe('pending_kyc');
    expect(tracker.currency).toBe('KES');
    expect(tracker.steps.find((s) => s.key === 'initiated')?.state).toBe('complete');
    expect(tracker.steps.find((s) => s.key === 'kyc')?.state).toBe('active');
    expect(tracker.steps.find((s) => s.key === 'settlement')?.state).toBe('pending');
    expect(tracker.canRetry).toBe(false);
    expect(tracker.actions).toHaveLength(0);
  });

  it('marks transfer active while processing bank transfer', () => {
    const tracker = buildOffRampTracker('processing', { currency: 'GHS', message: 'Sending' });
    expect(tracker.label).toBe('Processing bank transfer');
    expect(tracker.steps.find((s) => s.key === 'kyc')?.state).toBe('complete');
    expect(tracker.steps.find((s) => s.key === 'transfer')?.state).toBe('active');
    expect(tracker.message).toBe('Sending');
  });

  it('completes all steps when settled', () => {
    const tracker = buildTrackerFromAnchorStatus('completed', { currency: 'NGN' });
    expect(tracker.status).toBe('settled');
    expect(tracker.steps.every((s) => s.state === 'complete')).toBe(true);
    expect(tracker.actions).toHaveLength(0);
  });

  it('exposes retry and support escalation options when failed', () => {
    const tracker = buildTrackerFromAnchorStatus('error', {
      currency: 'NGN',
      message: 'Bank rejected transfer',
    });
    expect(tracker.status).toBe('failed');
    expect(tracker.canRetry).toBe(true);
    expect(tracker.canEscalate).toBe(true);
    expect(tracker.actions.map((a) => a.type)).toEqual(['retry', 'support']);
    expect(tracker.steps.find((s) => s.key === 'transfer')?.state).toBe('failed');
  });

  it('exposes escalation but not retry for refunded payouts', () => {
    const tracker = buildOffRampTracker('refunded');
    expect(tracker.canRetry).toBe(false);
    expect(tracker.canEscalate).toBe(true);
    expect(tracker.actions.map((a) => a.type)).toEqual(['support']);
  });

  it('identifies terminal statuses', () => {
    expect(isTerminalOffRampStatus('settled')).toBe(true);
    expect(isTerminalOffRampStatus('failed')).toBe(true);
    expect(isTerminalOffRampStatus('refunded')).toBe(true);
    expect(isTerminalOffRampStatus('processing')).toBe(false);
  });
});
