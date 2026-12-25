import { NextResponse } from 'next/server';
import {
  fieldTeamApiConfigured,
  isAuthorizedFieldTeamRequest,
} from '@/lib/tree-health/field-team-auth';
import { exportReviewedTreeHealthSamples } from '@/lib/tree-health/image-prediction';

export const runtime = 'nodejs';

export async function GET(request: Request): Promise<NextResponse> {
  if (!fieldTeamApiConfigured()) {
    return NextResponse.json({ error: 'Field team access is not configured.' }, { status: 503 });
  }
  if (!isAuthorizedFieldTeamRequest(request.headers.get('authorization'))) {
    return NextResponse.json({ error: 'Unauthorized.' }, { status: 401 });
  }
  try {
    const samples = await exportReviewedTreeHealthSamples();
    return NextResponse.json(
      { exportedAt: new Date().toISOString(), count: samples.length, samples },
      {
        headers: {
          'Cache-Control': 'private, no-store',
          'Content-Disposition': 'attachment; filename="tree-health-training-corrections.json"',
        },
      }
    );
  } catch (error) {
    console.error('[tree-health-predictions] Could not export field corrections:', error);
    return NextResponse.json({ error: 'Could not export training corrections.' }, { status: 500 });
  }
}
