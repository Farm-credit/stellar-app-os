import { NextResponse, type NextRequest } from 'next/server';
import { getPool } from '@/lib/db/client';
import { seedErrorResponse } from '@/lib/seed-distribution/http';
import {
  appendSeedProvenanceEvent,
  getSeedBatch,
  listProvenanceEvents,
  parseAppendProvenanceInput,
} from '@/lib/seed-distribution/service';

export const runtime = 'nodejs';

type RouteContext = { params: Promise<{ id: string }> };

export async function GET(_request: NextRequest, context: RouteContext): Promise<NextResponse> {
  try {
    const { id } = await context.params;
    const batch = await getSeedBatch(getPool(), id);
    if (!batch) {
      return NextResponse.json(
        { error: 'Seed batch not found.', code: 'not_found' },
        { status: 404 }
      );
    }
    const events = await listProvenanceEvents(getPool(), id);
    return NextResponse.json(events, {
      headers: { 'Cache-Control': 'private, no-store' },
    });
  } catch (error) {
    return seedErrorResponse(error, 'api/seed-batches/[id]/provenance');
  }
}

export async function POST(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  try {
    const { id } = await context.params;
    const input = parseAppendProvenanceInput(await request.json());
    const event = await appendSeedProvenanceEvent(getPool(), id, input);
    return NextResponse.json(event, { status: 201 });
  } catch (error) {
    return seedErrorResponse(error, 'api/seed-batches/[id]/provenance');
  }
}
