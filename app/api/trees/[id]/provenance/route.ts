import { NextResponse } from 'next/server';
import { getPool } from '@/lib/db/client';
import { seedErrorResponse } from '@/lib/seed-distribution/http';
import { getTreeSeedProvenance } from '@/lib/seed-distribution/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type RouteContext = { params: Promise<{ id: string }> };

export async function GET(_request: Request, context: RouteContext): Promise<NextResponse> {
  try {
    const { id } = await context.params;
    const provenance = await getTreeSeedProvenance(getPool(), id);
    if (!provenance) {
      return NextResponse.json(
        { error: 'No seed provenance found for this tree profile.', code: 'not_found' },
        { status: 404 }
      );
    }
    return NextResponse.json(
      { provenance, treeProfileId: provenance.treeProfileId },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (error) {
    return seedErrorResponse(error, 'api/trees/[id]/provenance');
  }
}
