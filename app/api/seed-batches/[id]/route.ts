import { NextResponse, type NextRequest } from 'next/server';
import { getPool } from '@/lib/db/client';
import { seedErrorResponse } from '@/lib/seed-distribution/http';
import { getSeedBatch, updateSeedBatch } from '@/lib/seed-distribution/service';

export const runtime = 'nodejs';

type RouteContext = { params: Promise<{ id: string }> };

export async function GET(_request: Request, context: RouteContext): Promise<NextResponse> {
  try {
    const { id } = await context.params;
    const batch = await getSeedBatch(getPool(), id);
    if (!batch) {
      return NextResponse.json(
        { error: 'Seed batch not found.', code: 'not_found' },
        { status: 404 }
      );
    }
    return NextResponse.json(batch, {
      headers: { 'Cache-Control': 'private, no-store' },
    });
  } catch (error) {
    return seedErrorResponse(error, 'api/seed-batches/[id]');
  }
}

export async function PATCH(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  try {
    const { id } = await context.params;
    const body = (await request.json()) as Record<string, unknown>;
    const treeProfileId =
      typeof body.treeProfileId === 'string' && body.treeProfileId.trim()
        ? body.treeProfileId.trim()
        : undefined;
    const provenanceNotes =
      typeof body.provenanceNotes === 'string' ? body.provenanceNotes.trim() : undefined;
    const storageLocation =
      typeof body.storageLocation === 'string' ? body.storageLocation.trim() : undefined;
    const batch = await updateSeedBatch(getPool(), id, {
      treeProfileId,
      provenanceNotes,
      storageLocation,
    });
    return NextResponse.json(batch);
  } catch (error) {
    return seedErrorResponse(error, 'api/seed-batches/[id]');
  }
}
