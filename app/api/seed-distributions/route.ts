import { NextResponse, type NextRequest } from 'next/server';
import { getPool } from '@/lib/db/client';
import { seedErrorResponse } from '@/lib/seed-distribution/http';
import {
  createSeedDistribution,
  listSeedDistributions,
  parseCreateSeedDistributionInput,
} from '@/lib/seed-distribution/service';
import { SEED_DISTRIBUTION_STATUSES, type SeedDistributionStatus } from '@/types/seed-batch';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    const { searchParams } = request.nextUrl;
    const rawStatus = searchParams.get('status');
    if (rawStatus && !(SEED_DISTRIBUTION_STATUSES as readonly string[]).includes(rawStatus)) {
      return NextResponse.json(
        { error: 'status is invalid.', code: 'validation_error' },
        { status: 400 }
      );
    }
    const distributions = await listSeedDistributions(getPool(), {
      seedBankId: searchParams.get('seedBankId') ?? undefined,
      batchId: searchParams.get('batchId') ?? undefined,
      treeProfileId: searchParams.get('treeProfileId') ?? undefined,
      status: (rawStatus as SeedDistributionStatus | null) ?? undefined,
    });
    return NextResponse.json(distributions, {
      headers: { 'Cache-Control': 'private, no-store' },
    });
  } catch (error) {
    return seedErrorResponse(error, 'api/seed-distributions');
  }
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    const input = parseCreateSeedDistributionInput(await request.json());
    const distribution = await createSeedDistribution(getPool(), input);
    return NextResponse.json(distribution, { status: 201 });
  } catch (error) {
    return seedErrorResponse(error, 'api/seed-distributions');
  }
}
