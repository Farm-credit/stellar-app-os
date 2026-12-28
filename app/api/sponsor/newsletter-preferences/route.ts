/**
 * Sponsor opt-in/out for the monthly forest health newsletter (#1703).
 * GET/PUT /api/sponsor/newsletter-preferences — bound to the wallet in the
 * caller's access token (same Freighter auth as leaderboard privacy).
 */
import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { StrKey } from '@stellar/stellar-sdk';
import { verifyPlanterJwt } from '@/lib/auth/jwt';
import { getPool } from '@/lib/db/client';
import { NO_STORE } from '@/lib/newsletter/forest-health/http';
import { newsletterPreferencesSchema } from '@/lib/newsletter/forest-health/schema';
import {
  getNewsletterPreferences,
  saveNewsletterPreferences,
} from '@/lib/newsletter/forest-health/store';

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
    { error: 'Verify your wallet to manage newsletter preferences.' },
    { status: 401, headers: NO_STORE }
  );

export async function GET(request: NextRequest) {
  const wallet = await authenticatedWallet(request);
  if (!wallet) return unauthorised();
  try {
    return NextResponse.json(await getNewsletterPreferences(getPool(), wallet), {
      headers: NO_STORE,
    });
  } catch {
    return NextResponse.json(
      { error: 'Unable to load newsletter preferences.' },
      { status: 503, headers: NO_STORE }
    );
  }
}

export async function PUT(request: NextRequest) {
  const wallet = await authenticatedWallet(request);
  if (!wallet) return unauthorised();
  const parsed = newsletterPreferencesSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? 'Invalid preferences.' },
      { status: 400, headers: NO_STORE }
    );
  }
  try {
    await saveNewsletterPreferences(getPool(), wallet, parsed.data);
    return NextResponse.json(parsed.data, { headers: NO_STORE });
  } catch {
    return NextResponse.json(
      { error: 'Unable to save newsletter preferences.' },
      { status: 503, headers: NO_STORE }
    );
  }
}
