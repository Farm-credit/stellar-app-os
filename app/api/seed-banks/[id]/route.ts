import { NextResponse } from 'next/server';
import { getPool } from '@/lib/db/client';
import { seedErrorResponse } from '@/lib/seed-distribution/http';
import { getSeedBank } from '@/lib/seed-distribution/service';

export const runtime = 'nodejs';

type RouteContext = { params: Promise<{ id: string }> };

export async function GET(_request: Request, context: RouteContext): Promise<NextResponse> {
  try {
    const { id } = await context.params;
    const seedBank = await getSeedBank(getPool(), id);
    if (!seedBank) {
      return NextResponse.json(
        { error: 'Seed bank not found.', code: 'not_found' },
        { status: 404 }
      );
    }
    return NextResponse.json(seedBank, {
      headers: { 'Cache-Control': 'private, no-store' },
    });
  } catch (error) {
    return seedErrorResponse(error, 'api/seed-banks/[id]');
  }
}
