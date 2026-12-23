import { NextResponse } from 'next/server';
import {
  CharityApplicationError,
  isValidCharityEmail,
  listCharityApplications,
  submitCharityApplication,
} from '@/lib/charity/store';

export const runtime = 'nodejs';

export async function POST(request: Request) {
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

  const requiredFields = [
    'organizationName',
    'contactName',
    'contactEmail',
    'registrationNumber',
    'country',
    'mission',
  ];

  const missingFields = requiredFields.filter((field) => {
    const value = payload[field];
    return typeof value !== 'string' || value.trim().length === 0;
  });

  if (missingFields.length > 0) {
    return NextResponse.json(
      {
        error: 'Missing required fields',
        missingFields,
      },
      { status: 400 }
    );
  }

  const contactEmail = String(payload.contactEmail).trim();
  if (!isValidCharityEmail(contactEmail)) {
    return NextResponse.json({ error: 'Invalid contactEmail format' }, { status: 400 });
  }

  try {
    const application = submitCharityApplication(payload);
    return NextResponse.json(
      {
        message: 'Charity partnership application received',
        application,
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

export function GET() {
  const applications = listCharityApplications();
  return NextResponse.json({
    applications,
    count: applications.length,
  });
}
