import { NextResponse } from 'next/server';
import {
  isAuthorizedFieldTeamRequest,
  fieldTeamApiConfigured,
} from '@/lib/tree-health/field-team-auth';
import {
  correctTreeHealthPrediction,
  type TreeHealthIssue,
} from '@/lib/tree-health/image-prediction';

export const runtime = 'nodejs';

const ISSUES = new Set<TreeHealthIssue>(['pest_damage', 'drought_stress', 'disease', 'healthy']);

export async function PATCH(
  request: Request,
  context: { params: Promise<{ predictionId: string }> }
): Promise<NextResponse> {
  if (!fieldTeamApiConfigured()) {
    return NextResponse.json({ error: 'Field team access is not configured.' }, { status: 503 });
  }
  if (!isAuthorizedFieldTeamRequest(request.headers.get('authorization'))) {
    return NextResponse.json({ error: 'Unauthorized.' }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Request body must be valid JSON.' }, { status: 400 });
  }
  if (typeof body !== 'object' || body === null) {
    return NextResponse.json({ error: 'Request body must be an object.' }, { status: 400 });
  }
  const input = body as Record<string, unknown>;
  const treeId = typeof input.treeId === 'string' ? input.treeId.trim() : '';
  const reviewer = typeof input.reviewer === 'string' ? input.reviewer.trim() : '';
  const correction = input.correction;
  if (
    !treeId ||
    treeId.length > 200 ||
    !reviewer ||
    reviewer.length > 100 ||
    !ISSUES.has(correction as TreeHealthIssue)
  ) {
    return NextResponse.json(
      { error: 'A valid treeId, reviewer, and correction are required.' },
      { status: 400 }
    );
  }

  try {
    const { predictionId } = await context.params;
    const prediction = await correctTreeHealthPrediction({
      treeId,
      predictionId,
      correction: correction as TreeHealthIssue,
      reviewedBy: reviewer,
    });
    return prediction
      ? NextResponse.json({ prediction })
      : NextResponse.json({ error: 'Prediction not found.' }, { status: 404 });
  } catch (error) {
    console.error('[tree-health-predictions] Could not save field correction:', error);
    return NextResponse.json({ error: 'Could not save field correction.' }, { status: 500 });
  }
}
