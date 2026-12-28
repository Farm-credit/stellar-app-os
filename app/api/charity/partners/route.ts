import { NextResponse } from 'next/server';
import { buildOnboardingProgress } from '@/lib/charity/onboarding';
import {
  CharityApplicationError,
  getCharityApplication,
  listCharityApplications,
  submitCharityApplication,
} from '@/lib/charity/store';

export const runtime = 'nodejs';

const MAX_LOGO_BYTES = 2 * 1024 * 1024;

function withOnboarding<T extends { completedSteps: number }>(application: T) {
  return { ...application, onboarding: buildOnboardingProgress(application.completedSteps) };
}

async function readPayload(request: Request): Promise<Record<string, unknown>> {
  const contentType = request.headers.get('content-type') ?? '';

  if (contentType.includes('multipart/form-data')) {
    const form = await request.formData();
    const payload: Record<string, unknown> = {};

    for (const [key, value] of form.entries()) {
      if (key === 'logo' && typeof value !== 'string') {
        const file = value;
        if (file.size === 0) continue;
        if (!file.type.startsWith('image/')) {
          throw new CharityApplicationError('Logo must be an image file', 400);
        }
        if (file.size > MAX_LOGO_BYTES) {
          throw new CharityApplicationError('Logo file must be 2 MB or smaller', 400);
        }
        const bytes = Buffer.from(await file.arrayBuffer());
        payload.logoUrl = `data:${file.type};base64,${bytes.toString('base64')}`;
      } else if (typeof value === 'string') {
        payload[key] = value;
      }
    }

    return payload;
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    throw new CharityApplicationError('Invalid JSON payload', 400);
  }

  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new CharityApplicationError('Request body must be a JSON object', 400);
  }

  return body as Record<string, unknown>;
}

export async function POST(request: Request) {
  try {
    const payload = await readPayload(request);
    const application = submitCharityApplication(payload);

    return NextResponse.json(
      {
        message: 'Charity partnership application received',
        applicationId: application.id,
        application: withOnboarding(application),
      },
      { status: 201 }
    );
  } catch (error) {
    if (error instanceof CharityApplicationError) {
      return NextResponse.json(
        {
          error: error.message,
          ...(error.missingFields.length > 0 ? { missingFields: error.missingFields } : {}),
        },
        { status: error.status }
      );
    }
    return NextResponse.json({ error: 'Unable to submit application' }, { status: 500 });
  }
}

export function GET(request: Request) {
  const url = new URL(request.url);
  const id = url.searchParams.get('applicationId') ?? url.searchParams.get('id');

  if (id) {
    const application = getCharityApplication(id);
    if (!application) {
      return NextResponse.json({ error: 'Application not found' }, { status: 404 });
    }
    return NextResponse.json({ application: withOnboarding(application) });
  }

  const applications = listCharityApplications().map((application) => withOnboarding(application));

  return NextResponse.json({ applications, count: applications.length });
}
