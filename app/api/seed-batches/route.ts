import { NextResponse, type NextRequest } from 'next/server';
import { getPool } from '@/lib/db/client';
import { seedErrorResponse } from '@/lib/seed-distribution/http';
import {
  createSeedBatch,
  listSeedBatches,
  parseCreateSeedBatchInput,
} from '@/lib/seed-distribution/service';
import { SEED_BATCH_STAGES, type SeedBatchStage } from '@/types/seed-batch';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    const { searchParams } = request.nextUrl;
    const rawStage = searchParams.get('stage') ?? searchParams.get('status');
    if (rawStage && !(SEED_BATCH_STAGES as readonly string[]).includes(rawStage)) {
      return NextResponse.json(
        { error: 'stage is invalid.', code: 'validation_error' },
        { status: 400 }
      );
    }
    const batches = await listSeedBatches(getPool(), {
      seedBankId: searchParams.get('seedBankId') ?? undefined,
      species: searchParams.get('species') ?? undefined,
      stage: (rawStage as SeedBatchStage | null) ?? undefined,
      treeProfileId: searchParams.get('treeProfileId') ?? undefined,
    });
    return NextResponse.json(batches, {
      headers: { 'Cache-Control': 'private, no-store' },
    });
  } catch (error) {
    return seedErrorResponse(error, 'api/seed-batches');
  }
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    const input = parseCreateSeedBatchInput(await request.json());
    const batch = await createSeedBatch(getPool(), input);
    return NextResponse.json(batch, { status: 201 });
  } catch (error) {
    return seedErrorResponse(error, 'api/seed-batches');
  }
}
