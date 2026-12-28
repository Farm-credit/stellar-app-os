import { NextResponse, type NextRequest } from 'next/server';
import { getPool } from '@/lib/db/client';
import { seedErrorResponse } from '@/lib/seed-distribution/http';
import { transitionSeedBatchStatus } from '@/lib/seed-distribution/service';
import { SEED_BATCH_STAGES, type SeedBatchStage } from '@/types/seed-batch';

export const runtime = 'nodejs';

type RouteContext = { params: Promise<{ id: string }> };

export async function PATCH(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  try {
    const { id } = await context.params;
    const body = (await request.json()) as Record<string, unknown>;
    const stage = body.stage ?? body.status;
    if (typeof stage !== 'string' || !(SEED_BATCH_STAGES as readonly string[]).includes(stage)) {
      return NextResponse.json(
        { error: 'stage is invalid.', code: 'validation_error' },
        { status: 400 }
      );
    }
    const batch = await transitionSeedBatchStatus(getPool(), id, stage as SeedBatchStage, {
      location: typeof body.location === 'string' ? body.location.trim() : undefined,
      actor: typeof body.actor === 'string' ? body.actor.trim() : undefined,
      notes: typeof body.notes === 'string' ? body.notes.trim() : undefined,
    });
    return NextResponse.json(batch);
  } catch (error) {
    return seedErrorResponse(error, 'api/seed-batches/[id]/status');
  }
}
