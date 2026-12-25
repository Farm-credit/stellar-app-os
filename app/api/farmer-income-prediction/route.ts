/**
 * /api/farmer-income-prediction — Issue #1359
 *
 * Predicts potential farmer income from a carbon project based on land size,
 * location/region, practice type and historical carbon prices.
 *
 * POST /api/farmer-income-prediction
 *   Body: { landSizeHectares, location, practiceType, projectDurationYears? }
 *   → 200 { prediction, priceBasis, assumptions }
 *   → 400 { error, details: string[] }
 *
 * GET /api/farmer-income-prediction
 *   → 200 metadata describing inputs, supported practices and yield assumptions
 *   GET /api/farmer-income-prediction?landSizeHectares=...&location=...&practiceType=...
 *   → 200 { prediction, priceBasis, assumptions }
 */

import { NextResponse } from 'next/server';
import {
  getIncomePredictionMetadata,
  incomePredictionSchema,
  predictIncomePrediction,
} from '@/lib/api/farmer-income-prediction-v1';

export const runtime = 'nodejs';

function validationDetails(error: {
  issues: Array<{ path: Array<string | number>; message: string }>;
}): string[] {
  return error.issues.map((issue) => {
    const path = issue.path.join('.');
    return path ? `${path}: ${issue.message}` : issue.message;
  });
}

function predictionResponse(body: unknown): NextResponse {
  const parsed = incomePredictionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Invalid income prediction request', details: validationDetails(parsed.error) },
      { status: 400 }
    );
  }

  try {
    return NextResponse.json(predictIncomePrediction(parsed.data));
  } catch (error) {
    return NextResponse.json(
      {
        error: 'Unable to generate income prediction',
        details: [error instanceof Error ? error.message : 'Unknown error'],
      },
      { status: 500 }
    );
  }
}

export function GET(request: Request): NextResponse {
  const params = new URL(request.url).searchParams;
  if (!params.has('landSizeHectares')) {
    return NextResponse.json(getIncomePredictionMetadata());
  }

  const body: Record<string, unknown> = Object.fromEntries(params.entries());
  body.landSizeHectares = Number(body.landSizeHectares);
  if (body.projectDurationYears !== undefined) {
    body.projectDurationYears = Number(body.projectDurationYears);
  }
  if (body.durationYears !== undefined) {
    body.durationYears = Number(body.durationYears);
  }
  return predictionResponse(body);
}

export async function POST(request: Request): Promise<NextResponse> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: 'Invalid income prediction request', details: ['Request body must be valid JSON'] },
      { status: 400 }
    );
  }

  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return NextResponse.json(
      {
        error: 'Invalid income prediction request',
        details: ['Request body must be a JSON object'],
      },
      { status: 400 }
    );
  }

  return predictionResponse(body);
}
