import { NextResponse, type NextRequest } from 'next/server';
import { getPool } from '@/lib/db/client';
import { seedErrorResponse } from '@/lib/seed-distribution/http';
import {
  createSeedBank,
  listSeedBanks,
  parseCreateSeedBankInput,
} from '@/lib/seed-distribution/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    const partnerOrg = request.nextUrl.searchParams.get('partnerOrg') ?? undefined;
    const seedBanks = await listSeedBanks(getPool(), { partnerOrg });
    return NextResponse.json(seedBanks, {
      headers: { 'Cache-Control': 'private, no-store' },
    });
  } catch (error) {
    return seedErrorResponse(error, 'api/seed-banks');
  }
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    const input = parseCreateSeedBankInput(await request.json());
    const seedBank = await createSeedBank(getPool(), input);
    return NextResponse.json(seedBank, { status: 201 });
  } catch (error) {
    return seedErrorResponse(error, 'api/seed-banks');
  }
}
