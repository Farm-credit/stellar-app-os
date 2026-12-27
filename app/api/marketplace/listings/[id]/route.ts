import { NextResponse } from 'next/server';
import { getMarketplaceListing } from '@/lib/api/marketplace';
import { MARKETPLACE_NO_STORE_HEADERS } from '@/lib/marketplace/purchase-http';

export const runtime = 'nodejs';

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await context.params;
    const listing = await getMarketplaceListing(decodeURIComponent(id));
    if (!listing) {
      return NextResponse.json(
        { error: 'Marketplace listing not found.' },
        { status: 404, headers: MARKETPLACE_NO_STORE_HEADERS }
      );
    }
    return NextResponse.json({ listing }, { headers: MARKETPLACE_NO_STORE_HEADERS });
  } catch (error) {
    return NextResponse.json(
      {
        error: error instanceof Error ? error.message : 'Unable to load marketplace listing.',
      },
      { status: 500, headers: MARKETPLACE_NO_STORE_HEADERS }
    );
  }
}
