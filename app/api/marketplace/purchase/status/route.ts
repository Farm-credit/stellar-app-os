import { NextResponse } from 'next/server';
import {
  getMarketplacePurchaseStatus,
  normalizeMarketplaceNetwork,
} from '@/lib/marketplace/purchase-service';
import {
  MARKETPLACE_NO_STORE_HEADERS,
  marketplaceErrorResponse,
} from '@/lib/marketplace/purchase-http';

export const runtime = 'nodejs';

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const hash =
      searchParams.get('hash') ??
      searchParams.get('txHash') ??
      searchParams.get('transactionHash') ??
      '';
    if (!hash.trim()) {
      return NextResponse.json(
        { error: 'Transaction hash is required.', code: 'SUBMISSION_FAILED' },
        { status: 400, headers: MARKETPLACE_NO_STORE_HEADERS }
      );
    }

    const networkParam = searchParams.get('network');
    const response = await getMarketplacePurchaseStatus({
      hash: hash.trim(),
      network: normalizeMarketplaceNetwork(networkParam),
    });
    return NextResponse.json(response, { headers: MARKETPLACE_NO_STORE_HEADERS });
  } catch (error) {
    return marketplaceErrorResponse(error);
  }
}
