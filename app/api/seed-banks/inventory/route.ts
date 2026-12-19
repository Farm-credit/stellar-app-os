import { NextResponse, type NextRequest } from 'next/server';
import { getPool } from '@/lib/db/client';
import { seedErrorResponse } from '@/lib/seed-distribution/http';
import { getSeedBankInventoryDashboard } from '@/lib/seed-distribution/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    const partnerOrg = request.nextUrl.searchParams.get('partnerOrg') ?? undefined;
    const dashboard = await getSeedBankInventoryDashboard(getPool(), partnerOrg);
    return NextResponse.json(dashboard, {
      headers: { 'Cache-Control': 'private, no-store' },
    });
  } catch (error) {
    return seedErrorResponse(error, 'api/seed-banks/inventory');
  }
}
