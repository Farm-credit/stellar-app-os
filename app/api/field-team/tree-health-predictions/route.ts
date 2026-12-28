import { NextResponse } from 'next/server';
import {
  isAuthorizedFieldTeamRequest,
  fieldTeamApiConfigured,
} from '@/lib/tree-health/field-team-auth';
import {
  getTreeHealthPredictionAccuracy,
  listPendingTreeHealthPredictions,
} from '@/lib/tree-health/image-prediction';

export const runtime = 'nodejs';

export async function GET(request: Request): Promise<NextResponse> {
  if (!fieldTeamApiConfigured()) {
    return NextResponse.json({ error: 'Field team access is not configured.' }, { status: 503 });
  }
  if (!isAuthorizedFieldTeamRequest(request.headers.get('authorization'))) {
    return NextResponse.json({ error: 'Unauthorized.' }, { status: 401 });
  }
  try {
    const [predictions, accuracy] = await Promise.all([
      listPendingTreeHealthPredictions(),
      getTreeHealthPredictionAccuracy(),
    ]);
    return NextResponse.json(
      { predictions, accuracy },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (error) {
    console.error('[tree-health-predictions] Could not load field review queue:', error);
    return NextResponse.json({ error: 'Could not load prediction reviews.' }, { status: 500 });
  }
}
