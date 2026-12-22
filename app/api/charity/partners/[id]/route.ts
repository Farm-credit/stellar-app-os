import { NextResponse } from 'next/server';
import { buildOnboardingProgress, type CharityApplicationStatus } from '@/lib/charity/onboarding';
import {
  CharityApplicationError,
  getCharityApplication,
  updateCharityApplication,
  type CharityApplicationUpdate,
} from '@/lib/charity/store';

export const runtime = 'nodejs';

interface RouteContext {
  params: Promise<{ id: string }>;
}

function withOnboarding<T extends { completedSteps: number }>(application: T) {
  return { ...application, onboarding: buildOnboardingProgress(application.completedSteps) };
}

function errorResponse(error: CharityApplicationError) {
  return NextResponse.json(
    {
      error: error.message,
      ...(error.missingFields.length > 0 ? { missingFields: error.missingFields } : {}),
    },
    { status: error.status }
  );
}

export async function GET(_request: Request, { params }: RouteContext) {
  const { id } = await params;
  const application = getCharityApplication(id);
  if (!application) {
    return NextResponse.json({ error: 'Application not found' }, { status: 404 });
  }
  return NextResponse.json({ application: withOnboarding(application) });
}

/**
 * Updates onboarding progress or the review outcome for an application.
 * Approved applications receive a charity code and advance to the
 * "Charity code issued" step.
 */
export async function PATCH(request: Request, { params }: RouteContext) {
  const { id } = await params;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON payload' }, { status: 400 });
  }

  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return NextResponse.json({ error: 'Request body must be a JSON object' }, { status: 400 });
  }

  const payload = body as Record<string, unknown>;
  const update: CharityApplicationUpdate = {};

  if (payload.status !== undefined) {
    if (typeof payload.status !== 'string') {
      return NextResponse.json({ error: 'status must be a string' }, { status: 400 });
    }
    update.status = payload.status as CharityApplicationStatus;
  }

  const rawStage = payload.completedSteps ?? payload.onboardingStage;
  if (rawStage !== undefined) {
    if (typeof rawStage !== 'number') {
      return NextResponse.json({ error: 'completedSteps must be a number' }, { status: 400 });
    }
    update.completedSteps = rawStage;
  }

  if (update.status === undefined && update.completedSteps === undefined) {
    return NextResponse.json(
      { error: 'Provide status or completedSteps to update onboarding' },
      { status: 400 }
    );
  }

  try {
    const application = updateCharityApplication(id, update);
    return NextResponse.json({ application: withOnboarding(application) });
  } catch (error) {
    if (error instanceof CharityApplicationError) {
      return errorResponse(error);
    }
    return NextResponse.json({ error: 'Unable to update application' }, { status: 500 });
  }
}
