/**
 * GET /api/impact/:sponsor
 *
 * Returns the total CO2 offset, tree count, and per-species breakdown for a
 * given Stellar sponsor address by querying the CarbonCredits contract state.
 * Results are cached server-side for 30 seconds.
 *
 * Path params:
 *   sponsor  — Stellar public key (G… 56-char base32)
 * Query params:
 *   status   ℔ optional; one of All, Pending, Planted, Verified, Failed
 *
 * Query params (optional):
 *   lat, lon — approximate user coordinates. When provided, each tree in the
 *              response gets a `distanceKm` field (approximate great-circle
 *              distance from the supplied point to the tree location).
 *
 * Responses:
 *   200  SponsorImpact JSON
 *   400  { error: "Invalid Stellar address" } or { error: "Invalid coordinates" }
 *   500  { error: string }
 *
 * Closes #545
 */

import { type NextRequest, NextResponse } from 'next/server';
import { createHash } from 'node:crypto';
import Stripe from 'stripe';
import { isValidStellarAddress, listBySponsor } from '@/lib/api/carbon-impact';
import { GRAMS_PER_XLM, settleCarbonCredits } from '@/lib/stellar/carbon-credits-client';
import {
  getSettlement,
  markSettlementFailed,
  markSettlementSettled,
  upsertSettlement,
} from '@/lib/db/client';

export const runtime = 'nodejs';

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY || 'sk_test_placeholder');

const SYMBOL_PATTERN = /^[A-Za-z0-9_]{1,32}$/;
const DEFAULT_SPONSOR_PROJECT = 'sponsor_impact';

function derivePaymentRef(paymentIntentId: string): string {
  if (SYMBOL_PATTERN.test(paymentIntentId)) {
    return paymentIntentId;
  }
  return createHash('sha256').update(paymentIntentId).digest('hex').slice(0, 32);
}

function xlmAmountToGrams(xlmAmount: number): number {
  return Math.max(1, Math.round(xlmAmount * GRAMS_PER_XLM));
}

interface Tree {
  species?: string;
  co2Offset?: number;
  status?: string;
  location?: {
    lat: number | null;
    lon: number | null;
  };
  distanceKm?: number;
}

interface SponsorImpact {
  totalCo2Offset: number;
  treeCount: number;
  perSpecies: Record<string, number>;
  cachedAt: string;
  trees?: Tree[];
  location?: {
    lat: number | null;
    lon: number | null;
  };
  distanceKm?: number;
}

const EARTH_RADIUS_KM = 6371;
const toRad = (value: number) => (value * Math.PI) / 180;

function isValidLatitude(lat: number | null): lat is number {
  return lat !== null && !Number.isNaN(lat) && lat >= -90 && lat <= 90;
}

function isValidLongitude(lon: number | null): lon is number {
  return lon !== null && !Number.isNaN(lon) && lon >= -180 && lon <= 180;
}

function haversineDistance(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return EARTH_RADIUS_KM * c;
}

async function getXlmPriceInUsd(): Promise<number> {
  const fallbackRate = 0.12; // $0.12 per XLM
  try {
    const response = await fetch(
      'https://api.coingecko.com/api/v3/simple/price?ids=stellar&vs_currencies=usd'
    );
    const data = await response.json();
    return data.stellar?.usd ?? fallbackRate;
  } catch {
    return fallbackRate;
  }
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ sponsor: string }> }
) {
  try {
    const { sponsor: rawSponsor } = await params;
    const sponsor = rawSponsor?.trim() || '';

    if (!sponsor) {
      return NextResponse.json({ error: 'sponsor address is required' }, { status: 400 });
    }

    if (!isValidStellarAddress(sponsor)) {
      return NextResponse.json(
        { error: 'Invalid Stellar address — must be a 56-character G․ public key' },
        { status: 400 }
      );
    }

    const searchParams = request.nextUrl.searchParams;
    const latParam = searchParams.get('lat');
    const lonParam = searchParams.get('lon');
    const lat = latParam === null ? null : Number(latParam);
    const lon = lonParam === null ? null : Number(lonParam);

    if (
      (latParam !== null || lonParam !== null) &&
      (!isValidLatitude(lat) || !isValidLongitude(lon))
    ) {
      return NextResponse.json(
        { error: 'Invalid coordinates — lat must be in [-90, 90] and lon in [-180, 180]' },
        { status: 400 }
      );
    }

    const rawStatus = searchParams.get('status')?.trim() ?? '';

    const allowedStatuses = new Set(['all', 'pending', 'planted', 'verified', 'failed']);
    if (rawStatus && !allowedStatuses.has(rawStatus.toLowerCase())) {
      return NextResponse.json(
        {
          error: 'Invalid status filter — must be one of: All, Pending, Planted, Verified, Failed',
        },
        { status: 400 }
      );
    }

    const filterStatus = rawStatus.toLowerCase() === 'all' ? '' : rawStatus.toLowerCase();

    // Aggregate all trees for the sponsor, handling pagination for large datasets.
    let cursor: string | null = null;
    const trees: Tree[] = [];
    const perSpecies: Record<string, number> = {};
    let totalCo2Offset = 0;
    let treeCount = 0;

    do {
      const page = await listBySponsor(sponsor, cursor);
      for (const tree of page.trees ?? []) {
        const treeItem = tree as Tree;
        if (filterStatus && treeItem.status?.toLowerCase() !== filterStatus) {
          continue;
        }
        trees.push(treeItem);
        treeCount += 1;
        totalCo2Offset += treeItem.co2Offset ?? 0;
        const species = treeItem.species ?? 'Unknown';
        perSpecies[species] = (perSpecies[species] ?? 0) + 1;
      }
      cursor = page.nextCursor ?? null;
    } while (cursor);

    const impact: SponsorImpact = {
      totalCo2Offset,
      treeCount,
      perSpecies,
      cachedAt: new Date().toISOString(),
      trees,
    };

    if (lat !== null && lon !== null) {
      if (Array.isArray(impact.trees)) {
        impact.trees = impact.trees.map((tree: Tree) => {
          if (tree?.location?.lat != null && tree?.location?.lon != null) {
            return {
              ...tree,
              distanceKm: haversineDistance(lat, lon, tree.location.lat, tree.location.lon),
            };
          }
          return tree;
        });
      }
      if (impact?.location?.lat != null && impact?.location?.lon != null) {
        impact.distanceKm = haversineDistance(lat, lon, impact.location.lat, impact.location.lon);
      }
    }

    return NextResponse.json(impact, {
      headers: {
        'Cache-Control': 'public, s-maxage=30, stale-while-revalidate=10',
        'X-Cached-At': impact.cachedAt,
      },
    });
  } catch (err) {
    console.error('[api/impact/:sponsor] error:', err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Internal server error' },
      { status: 500 }
    );
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ sponsor: string }> }
) {
  try {
    const { sponsor: rawSponsor } = await params;
    const sponsor = rawSponsor?.trim() || '';

    if (!sponsor || !isValidStellarAddress(sponsor)) {
      return NextResponse.json({ error: 'Invalid Stellar address' }, { status: 400 });
    }

    let body: Record<string, unknown>;
    try {
      body = (await request.json()) as Record<string, unknown>;
    } catch {
      return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
    }

    const { amount, paymentMethodId } = body || {};

    if (typeof amount !== 'number' || !Number.isFinite(amount) || amount <= 0) {
      return NextResponse.json(
        { error: 'Invalid amount — must be a positive number' },
        { status: 400 }
      );
    }

    if (!paymentMethodId || typeof paymentMethodId !== 'string') {
      return NextResponse.json({ error: 'Invalid paymentMethodId' }, { status: 400 });
    }

    const projectId =
      typeof body.projectId === 'string' && body.projectId.trim().length > 0
        ? body.projectId.trim()
        : DEFAULT_SPONSOR_PROJECT;

    if (!SYMBOL_PATTERN.test(projectId)) {
      return NextResponse.json(
        { error: 'Invalid projectId — must be 1-32 chars of [A-Za-z0-9_]' },
        { status: 400 }
      );
    }

    const headerIdempotencyKey = request.headers.get('idempotency-key')?.trim();
    const bodyIdempotencyKey =
      typeof body.idempotencyKey === 'string' ? body.idempotencyKey.trim() : undefined;
    const requestIdempotencyKey = headerIdempotencyKey || bodyIdempotencyKey || undefined;

    if (requestIdempotencyKey && requestIdempotencyKey.length > 255) {
      return NextResponse.json(
        { error: 'idempotencyKey must be at most 255 characters' },
        { status: 400 }
      );
    }

    const xlmPriceUsd = await getXlmPriceInUsd();
    const xlmAmount = amount / xlmPriceUsd;
    const amountGrams = xlmAmountToGrams(xlmAmount);

    const paymentIntentParams: Stripe.PaymentIntentCreateParams = {
      amount: Math.round(amount * 100), // Stripe expects cents
      currency: 'usd',
      payment_method: paymentMethodId,
      confirm: true,
      automatic_payment_methods: { enabled: true },
      metadata: {
        sponsor,
        projectId,
        amountGrams: String(amountGrams),
        xlmAmount: xlmAmount.toFixed(7),
      },
    };

    const paymentIntent = requestIdempotencyKey
      ? await stripe.paymentIntents.create(paymentIntentParams, {
          idempotencyKey: requestIdempotencyKey,
        })
      : await stripe.paymentIntents.create(paymentIntentParams);

    const paymentRef = derivePaymentRef(paymentIntent.id);

    // Idempotency: if this payment was already settled, return the recorded result.
    const existing = await getSettlement(sponsor, paymentIntent.id);
    if (existing && existing.status === 'settled') {
      return NextResponse.json(
        {
          success: true,
          idempotent: true,
          paymentIntentId: paymentIntent.id,
          sponsor,
          xlmAmount,
          xlmPriceUsd,
          amountGrams: existing.amount,
          settlementKey: paymentRef,
          txHash: existing.txHash,
          status: existing.status,
        },
        { status: 200 }
      );
    }

    // Persist a pending record before touching the chain so failures can be
    // queued for retry instead of being reported as success.
    await upsertSettlement({
      sponsor,
      paymentId: paymentIntent.id,
      amount: amountGrams,
      status: 'pending',
      txHash: null,
      lastError: null,
      nextRetryAt: null,
    });

    try {
      const settlement = await settleCarbonCredits({
        sponsor,
        xlmAmount,
        amountGrams,
        projectId,
        idempotencyKey: paymentRef,
        paymentIntentId: paymentIntent.id,
      });

      if (settlement.txHash) {
        await markSettlementSettled(sponsor, paymentIntent.id, settlement.txHash);
      } else {
        await upsertSettlement({
          sponsor,
          paymentId: paymentIntent.id,
          amount: amountGrams,
          status: 'settled',
          txHash: existing?.txHash ?? null,
          lastError: null,
          nextRetryAt: null,
        });
      }

      return NextResponse.json(
        {
          success: true,
          paymentIntentId: paymentIntent.id,
          sponsor,
          xlmAmount,
          xlmPriceUsd,
          amountGrams,
          settlementKey: paymentRef,
          txHash: settlement.txHash ?? existing?.txHash ?? null,
          alreadySettled: settlement.alreadySettled,
          status: 'settled',
        },
        { status: 201 }
      );
    } catch (settlementError) {
      const reason =
        settlementError instanceof Error ? settlementError.message : 'Contract settlement failed';

      console.error(
        `[api/impact/:sponsor] settlement failed for payment ${paymentIntent.id} (sponsor ${sponsor}):`,
        settlementError
      );

      // Compensating status: record the failure, bump the retry counter and
      // schedule the next retry attempt; never report silent success.
      await markSettlementFailed(sponsor, paymentIntent.id, reason);

      return NextResponse.json(
        {
          success: false,
          paymentIntentId: paymentIntent.id,
          sponsor,
          xlmAmount,
          xlmPriceUsd,
          amountGrams,
          settlementKey: paymentRef,
          status: 'settlement_failed',
          error: `Payment succeeded but on-chain settlement failed: ${reason}`,
        },
        { status: 502 }
      );
    }
  } catch (error) {
    console.error('[api/impact/:sponsor] payment error:', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Payment failed' },
      { status: 500 }
    );
  }
}
