import { NextResponse } from 'next/server';
import { getPool } from '@/lib/db/client';
import {
  getSellerTrustScores,
  SellerTrustQuerySchema,
} from '@/lib/marketplace/seller-trust-score';

export const runtime = 'nodejs';

/**
 * GET /api/marketplace/seller-trust?sellerId=<id>
 * GET /api/marketplace/seller-trust?sellerIds=<id1>,<id2>,...
 *
 * Returns live verified seller badges and computed trust scores derived from
 * planters, trees, verifier_audits, and disputes records.
 */
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const singleId = searchParams.get('sellerId');
  const multipleIds = searchParams.get('sellerIds');

  const rawIds = [
    ...(singleId ? [singleId] : []),
    ...(multipleIds ? multipleIds.split(',') : []),
  ]
    .map((id) => id.trim())
    .filter(Boolean);

  const parsed = SellerTrustQuerySchema.safeParse({ sellerIds: rawIds });
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: 'Invalid sellerId or sellerIds query parameter',
        details: parsed.error.flatten().fieldErrors,
      },
      { status: 400 }
    );
  }

  try {
    const scores = await getSellerTrustScores(getPool(), parsed.data.sellerIds);
    return NextResponse.json(
      {
        scores,
        updatedAt: new Date().toISOString(),
      },
      {
        headers: {
          'Cache-Control': 'public, max-age=30, stale-while-revalidate=60',
        },
      }
    );
  } catch (error) {
    console.error('[seller-trust] Failed to compute seller trust scores:', error);
    return NextResponse.json(
      { error: 'Unable to load seller trust score data.' },
      { status: 500 }
    );
  }
}
