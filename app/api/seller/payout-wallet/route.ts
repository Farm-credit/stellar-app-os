/**
 * Seller payout wallet configuration with multi-sig support (#2007).
 * GET/PUT /api/seller/payout-wallet — bound to the authenticated wallet.
 * Every save is verified against Horizon before it is persisted, and each
 * change is written to the audit log.
 */
import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { StrKey } from '@stellar/stellar-sdk';
import { verifyPlanterJwt } from '@/lib/auth/jwt';
import { getPool } from '@/lib/db/client';
import { NO_STORE } from '@/lib/newsletter/forest-health/http';
import { payoutConfigurationSchema } from '@/lib/marketplace/payout-wallets/schema';
import {
  PayoutVerificationError,
  verifyPayoutConfiguration,
} from '@/lib/marketplace/payout-wallets/verify';
import {
  getPayoutConfiguration,
  savePayoutConfiguration,
} from '@/lib/marketplace/payout-wallets/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

async function authenticatedWallet(request: NextRequest): Promise<string | null> {
  if (process.env.NODE_ENV === 'production' && !process.env.JWT_SECRET) return null;
  const authorization = request.headers.get('authorization');
  if (!authorization?.startsWith('Bearer ')) return null;
  const payload = await verifyPlanterJwt(authorization.slice(7));
  return payload?.type === 'access' &&
    typeof payload.sub === 'string' &&
    StrKey.isValidEd25519PublicKey(payload.sub)
    ? payload.sub
    : null;
}

const unauthorised = () =>
  NextResponse.json(
    { error: 'Verify your wallet to manage payout settings.' },
    { status: 401, headers: NO_STORE }
  );

export async function GET(request: NextRequest) {
  const wallet = await authenticatedWallet(request);
  if (!wallet) return unauthorised();
  try {
    const config = await getPayoutConfiguration(getPool(), wallet);
    return NextResponse.json(config, { headers: NO_STORE });
  } catch {
    return NextResponse.json(
      { error: 'Unable to load payout configuration.' },
      { status: 503, headers: NO_STORE }
    );
  }
}

export async function PUT(request: NextRequest) {
  const wallet = await authenticatedWallet(request);
  if (!wallet) return unauthorised();

  const parsed = payoutConfigurationSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? 'Invalid payout configuration.' },
      { status: 400, headers: NO_STORE }
    );
  }

  try {
    await verifyPayoutConfiguration(parsed.data);
  } catch (error) {
    if (error instanceof PayoutVerificationError) {
      return NextResponse.json(
        { error: error.message, errors: error.errors },
        { status: 422, headers: NO_STORE }
      );
    }
    return NextResponse.json(
      { error: 'Unable to verify payout configuration on Horizon.' },
      { status: 503, headers: NO_STORE }
    );
  }

  try {
    const saved = await savePayoutConfiguration(getPool(), wallet, parsed.data, {
      ip: request.headers.get('x-forwarded-for'),
      userAgent: request.headers.get('user-agent'),
    });
    return NextResponse.json(saved, { headers: NO_STORE });
  } catch {
    return NextResponse.json(
      { error: 'Unable to save payout configuration.' },
      { status: 503, headers: NO_STORE }
    );
  }
}
