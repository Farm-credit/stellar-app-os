/**
 * POST /api/anchor/callback
 *
 * Receives SEP-24 / SEP-31 transaction status callbacks from the Stellar
 * anchor (Fundable) for NGN, KES and GHS off-ramp payouts.
 *
 * Security:
 *   - Raw request body is verified against the `X-Anchor-Signature` header
 *     using HMAC-SHA256 (constant-time comparison, replay tolerance window).
 *   - Unsigned or tampered callbacks are rejected with 401.
 *
 * Idempotency:
 *   - Duplicate callbacks are ignored and return 200 with `duplicate: true`.
 *   - Terminal statuses are never overwritten by stale in-flight callbacks.
 */

import { NextResponse } from 'next/server';
import {
  ANCHOR_CALLBACK_SIGNATURE_HEADER,
  ANCHOR_CALLBACK_TOLERANCE_SECONDS,
  parseAnchorCallback,
  verifyAnchorCallbackSignature,
} from '@/lib/stellar/anchor-payout';
import { applyAnchorCallback } from '@/lib/db/anchor-payouts';
import { applyAnchorStatusToMatchingPayout } from '@/lib/farmers/paymentProcessing';
import { normalizeAnchorStatus } from '@/lib/stellar/offramp-tracker';

export const runtime = 'nodejs';

export async function POST(request: Request) {
  const secret =
    process.env.ANCHOR_CALLBACK_SECRET ?? process.env.STELLAR_ANCHOR_WEBHOOK_SECRET ?? '';
  if (!secret) {
    return NextResponse.json(
      { success: false, error: 'Anchor callback secret is not configured' },
      { status: 500 }
    );
  }

  let rawBody: string;
  try {
    rawBody = await request.text();
  } catch {
    return NextResponse.json(
      { success: false, error: 'Unable to read callback body' },
      { status: 400 }
    );
  }

  const signature =
    request.headers.get(ANCHOR_CALLBACK_SIGNATURE_HEADER) ??
    request.headers.get('x-webhook-signature');
  const timestampHeader =
    request.headers.get('x-anchor-timestamp') ?? request.headers.get('x-webhook-timestamp');

  const toleranceEnv = Number(process.env.ANCHOR_CALLBACK_TOLERANCE_SECONDS);
  const toleranceSeconds =
    Number.isFinite(toleranceEnv) && toleranceEnv > 0
      ? toleranceEnv
      : ANCHOR_CALLBACK_TOLERANCE_SECONDS;

  const valid = verifyAnchorCallbackSignature(rawBody, signature, secret, {
    timestampHeader,
    toleranceSeconds,
  });

  if (!valid) {
    console.warn('[anchor/callback] rejected callback with invalid signature');
    return NextResponse.json(
      { success: false, error: 'Invalid callback signature' },
      { status: 401 }
    );
  }

  let payload;
  try {
    payload = parseAnchorCallback(rawBody);
  } catch (error) {
    return NextResponse.json(
      {
        success: false,
        error: error instanceof Error ? error.message : 'Invalid callback payload',
      },
      { status: 400 }
    );
  }

  try {
    const result = await applyAnchorCallback(payload);

    // Best-effort sync for the in-memory payout tracker used by the off-ramp UI.
    // The DB upsert above is the source of truth for persistence/idempotency.
    try {
      applyAnchorStatusToMatchingPayout(payload.id, normalizeAnchorStatus(payload.rawStatus), {
        message: payload.message,
        externalTransactionId: payload.externalTransactionId,
        rawStatus: payload.rawStatus,
      });
    } catch (syncErr) {
      console.warn('[anchor/callback] in-memory tracker sync skipped:', syncErr);
    }

    console.log(
      '[AUDIT] anchor_callback processed',
      JSON.stringify({
        anchorTransactionId: payload.id,
        rawStatus: payload.rawStatus,
        action: result.action,
        duplicate: result.duplicate,
        currency: payload.currency ?? null,
        timestamp: new Date().toISOString(),
      })
    );

    return NextResponse.json({
      success: true,
      transactionId: payload.id,
      status: result.status,
      rawStatus: result.rawStatus,
      action: result.action,
      duplicate: result.duplicate,
    });
  } catch (error) {
    console.error('[anchor/callback] error:', error);
    return NextResponse.json(
      {
        success: false,
        error: error instanceof Error ? error.message : 'Failed to process anchor callback',
      },
      { status: 500 }
    );
  }
}
