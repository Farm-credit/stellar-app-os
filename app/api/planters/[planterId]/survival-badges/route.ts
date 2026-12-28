import { NextResponse } from 'next/server';
import { getPool } from '@/lib/db/client';
import { getPlanterSurvival } from '@/lib/gamification/planter-survival';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ planterId: string }> }
) {
  const { planterId } = await params;
  const id = Number(planterId);
  if (!/^[1-9][0-9]*$/.test(planterId) || !Number.isSafeInteger(id)) {
    return NextResponse.json({ error: 'Invalid planter ID' }, { status: 400 });
  }
  try {
    const summary = await getPlanterSurvival(getPool(), id);
    if (!summary) return NextResponse.json({ error: 'Planter not found' }, { status: 404 });
    return NextResponse.json({ summary }, { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    console.warn('[survival-badges] Unable to load verified survival results');
    return NextResponse.json(
      { error: 'Survival results are temporarily unavailable' },
      { status: 503 }
    );
  }
}
