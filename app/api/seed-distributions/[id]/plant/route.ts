import { NextResponse, type NextRequest } from 'next/server';
import { getPool } from '@/lib/db/client';
import { seedErrorResponse } from '@/lib/seed-distribution/http';
import {
  parsePlantDistributionInput,
  plantSeedDistribution,
} from '@/lib/seed-distribution/service';

export const runtime = 'nodejs';

type RouteContext = { params: Promise<{ id: string }> };

export async function POST(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  try {
    const { id } = await context.params;
    const input = parsePlantDistributionInput(await request.json());
    const distribution = await plantSeedDistribution(getPool(), id, input);
    return NextResponse.json(distribution);
  } catch (error) {
    return seedErrorResponse(error, 'api/seed-distributions/[id]/plant');
  }
}
