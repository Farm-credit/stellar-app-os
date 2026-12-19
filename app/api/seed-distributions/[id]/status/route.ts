import { NextResponse, type NextRequest } from 'next/server';
import { getPool } from '@/lib/db/client';
import { seedErrorResponse } from '@/lib/seed-distribution/http';
import { transitionSeedDistributionStatus } from '@/lib/seed-distribution/service';
import { SEED_DISTRIBUTION_STATUSES, type SeedDistributionStatus } from '@/types/seed-batch';

export const runtime = 'nodejs';

type RouteContext = { params: Promise<{ id: string }> };

export async function PATCH(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  try {
    const { id } = await context.params;
    const body = (await request.json()) as Record<string, unknown>;
    const status = body.status;
    if (
      typeof status !== 'string' ||
      !(SEED_DISTRIBUTION_STATUSES as readonly string[]).includes(status)
    ) {
      return NextResponse.json(
        { error: 'status is invalid.', code: 'validation_error' },
        { status: 400 }
      );
    }
    const updated = await transitionSeedDistributionStatus(
      getPool(),
      id,
      status as SeedDistributionStatus
    );
    return NextResponse.json(updated);
  } catch (error) {
    return seedErrorResponse(error, 'api/seed-distributions/[id]/status');
  }
}
