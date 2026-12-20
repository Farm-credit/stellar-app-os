'use client';

import { useEffect, useState } from 'react';
import {
  SellerTrustScoreSchema,
  type SellerTrustScore,
} from '@/lib/marketplace/seller-trust-score';

const scoreCache = new Map<string, SellerTrustScore>();
const inFlightRequests = new Map<string, Promise<SellerTrustScore | null>>();

async function fetchSellerTrustScore(sellerId: string): Promise<SellerTrustScore | null> {
  const cached = scoreCache.get(sellerId);
  if (cached) return cached;

  const existing = inFlightRequests.get(sellerId);
  if (existing) return existing;

  const promise = (async () => {
    try {
      const response = await fetch(
        `/api/marketplace/seller-trust?sellerId=${encodeURIComponent(sellerId)}`
      );
      if (!response.ok) return null;
      const payload = (await response.json()) as {
        scores?: Record<string, unknown>;
      };
      const rawScore = payload?.scores?.[sellerId];
      if (!rawScore) return null;

      const parsed = SellerTrustScoreSchema.safeParse(rawScore);
      if (!parsed.success) return null;

      scoreCache.set(sellerId, parsed.data);
      return parsed.data;
    } catch {
      return null;
    } finally {
      inFlightRequests.delete(sellerId);
    }
  })();

  inFlightRequests.set(sellerId, promise);
  return promise;
}

/**
 * Clears the in-memory trust score cache (useful in tests or forced refreshes).
 */
export function clearSellerTrustScoreCache(): void {
  scoreCache.clear();
  inFlightRequests.clear();
}

export function useSellerTrustScore(
  sellerId?: string,
  initialTrustScore?: SellerTrustScore | null
): {
  trustScore: SellerTrustScore | null;
  isLoading: boolean;
} {
  const [trustScore, setTrustScore] = useState<SellerTrustScore | null>(
    initialTrustScore ?? (sellerId ? (scoreCache.get(sellerId) ?? null) : null)
  );
  const [isLoading, setIsLoading] = useState<boolean>(
    Boolean(sellerId && !initialTrustScore && !scoreCache.has(sellerId))
  );

  useEffect(() => {
    if (initialTrustScore) {
      setTrustScore(initialTrustScore);
      setIsLoading(false);
      return;
    }

    if (!sellerId) {
      setTrustScore(null);
      setIsLoading(false);
      return;
    }

    const cached = scoreCache.get(sellerId);
    if (cached) {
      setTrustScore(cached);
      setIsLoading(false);
      return;
    }

    let cancelled = false;
    setIsLoading(true);

    void fetchSellerTrustScore(sellerId).then((result) => {
      if (cancelled) return;
      setTrustScore(result);
      setIsLoading(false);
    });

    return () => {
      cancelled = true;
    };
  }, [sellerId, initialTrustScore]);

  return { trustScore, isLoading };
}
