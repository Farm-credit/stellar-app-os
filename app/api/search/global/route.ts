import { NextResponse } from 'next/server';
import {
  isTransactionHash,
  searchLocal,
  transactionResult,
  type GlobalSearchResponse,
  type GlobalSearchResult,
} from '@/lib/global-search';

/**
 * GET /api/search/global?q=…
 *
 * Searches projects (name/description), farmers (ID/location) and, for a
 * 64-char hex query, looks the transaction up on Horizon.
 */
export async function GET(request: Request): Promise<NextResponse> {
  const q = (new URL(request.url).searchParams.get('q') ?? '').trim().slice(0, 100);
  const results: GlobalSearchResult[] = q ? searchLocal(q) : [];

  if (isTransactionHash(q)) {
    const horizon = process.env.NEXT_PUBLIC_HORIZON_URL;
    if (horizon) {
      try {
        const res = await fetch(`${horizon.replace(/\/$/, '')}/transactions/${q.toLowerCase()}`, {
          signal: AbortSignal.timeout(2000),
        });
        if (res.ok) results.push(transactionResult(q));
      } catch {
        // Horizon unreachable — fall through with local results only
      }
    }
  }

  const body: GlobalSearchResponse = { query: q, results };
  return NextResponse.json(body, {
    headers: { 'Cache-Control': 'public, s-maxage=60, stale-while-revalidate=60' },
  });
}
