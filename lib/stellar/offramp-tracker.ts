/**
 * Off-ramp status tracker — pure, client-safe helpers for rendering
 * step-by-step SEP-24 / SEP-31 payout progress (Issue #2026).
 *
 * No Node-only imports live here so the tracker can be rendered in both
 * server components and client components.
 */

import type { AnchorTransactionStatus, OffRampCurrency } from './anchor-payout';

export type OffRampTrackerStatus =
  | 'pending_kyc'
  | 'pending_transfer'
  | 'processing'
  | 'settled'
  | 'failed'
  | 'refunded';

export type OffRampStepKey = 'initiated' | 'kyc' | 'transfer' | 'settlement';

export type OffRampStepState = 'pending' | 'active' | 'complete' | 'failed';

export interface OffRampStep {
  key: OffRampStepKey;
  label: string;
  description: string;
  state: OffRampStepState;
}

export interface OffRampAction {
  type: 'retry' | 'support';
  label: string;
  description: string;
}

export interface OffRampTracker {
  status: OffRampTrackerStatus;
  label: string;
  currency?: OffRampCurrency;
  steps: OffRampStep[];
  canRetry: boolean;
  canEscalate: boolean;
  actions: OffRampAction[];
  message?: string;
  retryCount?: number;
  updatedAt?: string;
}

export const OFFRAMP_TRACKER_STATUS_LABELS: Record<OffRampTrackerStatus, string> = {
  pending_kyc: 'Pending KYC verification',
  pending_transfer: 'Waiting for transfer',
  processing: 'Processing bank transfer',
  settled: 'Settled',
  failed: 'Transfer failed',
  refunded: 'Refunded',
};

/**
 * Normalise the many SEP-24 / SEP-31 status strings emitted by anchors into
 * the canonical tracker stages used by the UI and persistence layer.
 */
export function normalizeAnchorStatus(rawStatus: string): OffRampTrackerStatus {
  const status = rawStatus.trim().toLowerCase();
  switch (status) {
    case 'pending_kyc':
    case 'kyc_required':
    case 'pending_customer_info_update':
    case 'pending_trust':
      return 'pending_kyc';
    case 'pending_user_transfer_start':
    case 'pending_user_transfer_complete':
    case 'pending_sender':
      return 'pending_transfer';
    case 'pending_anchor':
    case 'pending_stellar':
    case 'pending_external':
    case 'processing':
    case 'quoted':
    case 'pending':
      return 'processing';
    case 'completed':
    case 'settled':
    case 'success':
      return 'settled';
    case 'refunded':
    case 'refund':
      return 'refunded';
    case 'error':
    case 'failed':
    case 'expired':
    case 'no_market':
    case 'too_small':
    case 'too_large':
    case 'canceled':
    case 'cancelled':
      return 'failed';
    default:
      return 'processing';
  }
}

export function isTerminalOffRampStatus(status: OffRampTrackerStatus): boolean {
  return status === 'settled' || status === 'refunded' || status === 'failed';
}

export interface BuildOffRampTrackerOptions {
  currency?: OffRampCurrency;
  message?: string;
  retryCount?: number;
  updatedAt?: string;
}

/**
 * Build the full step-by-step tracker for a payout status.
 *
 * Steps:
 *   1. initiated  — payout request accepted by the platform
 *   2. kyc        — anchor KYC / customer information check
 *   3. transfer   — anchor is executing the bank / mobile-money transfer
 *   4. settlement — local currency credited to the farmer
 */
export function buildOffRampTracker(
  status: OffRampTrackerStatus,
  options: BuildOffRampTrackerOptions = {}
): OffRampTracker {
  const steps: OffRampStep[] = [
    {
      key: 'initiated',
      label: 'Payout initiated',
      description: 'Your off-ramp request has been received.',
      state: 'complete',
    },
    {
      key: 'kyc',
      label: 'KYC verification',
      description: 'Anchor is verifying your identity and payout details.',
      state: 'pending',
    },
    {
      key: 'transfer',
      label: 'Bank / mobile money transfer',
      description: 'Anchor is processing the local currency transfer.',
      state: 'pending',
    },
    {
      key: 'settlement',
      label: 'Settled',
      description: 'Funds credited to your account.',
      state: 'pending',
    },
  ];

  const setStep = (key: OffRampStepKey, state: OffRampStepState) => {
    const step = steps.find((s) => s.key === key);
    if (step) step.state = state;
  };

  switch (status) {
    case 'pending_kyc':
      setStep('kyc', 'active');
      break;
    case 'pending_transfer':
      setStep('kyc', 'complete');
      setStep('transfer', 'active');
      break;
    case 'processing':
      setStep('kyc', 'complete');
      setStep('transfer', 'active');
      break;
    case 'settled':
      setStep('kyc', 'complete');
      setStep('transfer', 'complete');
      setStep('settlement', 'complete');
      break;
    case 'failed':
      setStep('transfer', 'failed');
      break;
    case 'refunded':
      setStep('transfer', 'failed');
      setStep('settlement', 'failed');
      break;
  }

  const failed = status === 'failed';
  const actions: OffRampAction[] =
    status === 'failed'
      ? [
          {
            type: 'retry',
            label: 'Retry transfer',
            description: 'Re-submit this payout with the same destination details.',
          },
          {
            type: 'support',
            label: 'Contact support',
            description: 'Escalate to support with your payout reference for manual review.',
          },
        ]
      : [];

  return {
    status,
    label: OFFRAMP_TRACKER_STATUS_LABELS[status],
    currency: options.currency,
    steps,
    canRetry: failed,
    canEscalate: status === 'failed' || status === 'refunded',
    actions,
    message: options.message,
    retryCount: options.retryCount,
    updatedAt: options.updatedAt,
  };
}

/**
 * Convenience helper: build a tracker directly from a raw anchor status
 * (SEP-24 / SEP-31 transaction status string) or canonical tracker status.
 */
export function buildTrackerFromAnchorStatus(
  rawStatus: string,
  options: BuildOffRampTrackerOptions = {}
): OffRampTracker {
  return buildOffRampTracker(normalizeAnchorStatus(rawStatus), options);
}

export function isAnchorTransactionStatus(status: string): status is AnchorTransactionStatus {
  return [
    'pending_user_transfer_start',
    'pending_anchor',
    'pending_trust',
    'pending_sender',
    'pending_stellar',
    'pending_external',
    'pending_user_transfer_complete',
    'completed',
    'error',
    'refunded',
    'expired',
    'no_market',
    'too_small',
    'too_large',
  ].includes(status);
}
