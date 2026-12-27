import { NextResponse } from 'next/server';
import {
  MarketplaceTransactionError,
  type MarketplaceErrorCode,
} from '@/lib/stellar/carbon-marketplace';

export const MARKETPLACE_NO_STORE_HEADERS = { 'Cache-Control': 'no-store' } as const;

const ERROR_STATUS: Partial<Record<MarketplaceErrorCode, number>> = {
  LISTING_NOT_FOUND: 404,
  INVALID_BUYER: 400,
  INVALID_LISTING: 400,
  INVALID_QUANTITY: 400,
  CONTRACT_PAUSED: 409,
  SELF_TRADE: 409,
  LISTING_NOT_ACTIVE: 409,
  INSUFFICIENT_LIQUIDITY: 409,
  INSUFFICIENT_BALANCE: 409,
  RESTORE_REQUIRED: 409,
  CONTRACT_NOT_CONFIGURED: 503,
  SIMULATION_FAILED: 502,
  SUBMISSION_FAILED: 502,
};

export function marketplaceErrorResponse(error: unknown): NextResponse {
  if (error instanceof MarketplaceTransactionError) {
    return NextResponse.json(
      { error: error.message, code: error.code },
      { status: ERROR_STATUS[error.code] ?? 500, headers: MARKETPLACE_NO_STORE_HEADERS }
    );
  }
  return NextResponse.json(
    {
      error: error instanceof Error ? error.message : 'Marketplace request failed.',
      code: 'INTERNAL_ERROR',
    },
    { status: 500, headers: MARKETPLACE_NO_STORE_HEADERS }
  );
}

export async function parseJsonBody(request: Request): Promise<Record<string, unknown> | null> {
  try {
    const parsed: unknown = await request.json();
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}
