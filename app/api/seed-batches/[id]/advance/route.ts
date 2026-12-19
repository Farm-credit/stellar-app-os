import { NextResponse, type NextRequest } from 'next/server';
import { getPool } from '@/lib/db/client';
import { seedErrorResponse } from '@/lib/seed-distribution/http';
import {
  getSeedBatch,
  nextSeedStage,
  transitionSeedBatchStatus,
} from '@/lib/seed-distribution/service';
import { SEED_BATCH_STAGES, type SeedBatchStage } from '@/types/seed-batch';

export const runtime = 'nodejs';

type RouteContext = { params: Promise<{ id: string }> };

export async function POST(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  try {
    const { id } = await context.params;
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const pool = getPool();
    const batch = await getSeedBatch(pool, id);
    if (!batch) {
      return NextResponse.json(
        { error: 'Seed batch not found.', code: 'not_found' },
        { status: 404 }
      );
    }

    let target: SeedBatchStage | undefined;
    if (typeof body.stage === 'string') {
      if (!(SEED_BATCH_STAGES as readonly string[]).includes(body.stage)) {
        return NextResponse.json(
          { error: 'stage is invalid.', code: 'validation_error' },
          { status: 400 }
        );
      }
      target = body.stage as SeedBatchStage;
    } else {
      target = nextSeedStage(batch.stage);
    }
    if (!target) {
      return NextResponse.json(
        { error: 'Seed batch is already in the terminal stage.', code: 'invalid_transition' },
        { status: 400 }
      );
    }

    const updated = await transitionSeedBatchStatus(pool, id, target, {
      location: typeof body.location === 'string' ? body.location.trim() : undefined,
      actor: typeof body.actor === 'string' ? body.actor.trim() : undefined,
      notes: typeof body.notes === 'string' ? body.notes.trim() : undefined,
    });
    return NextResponse.json(updated);
  } catch (error) {
    return seedErrorResponse(error, 'api/seed-batches/[id]/advance');
  }
}
