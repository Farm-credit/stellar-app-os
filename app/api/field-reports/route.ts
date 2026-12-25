/**
 * GET /api/field-reports[?projectArea=...]
 *
 * Lists generated weekly field reports. Admin only. (#1692)
 */
import { timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';
import { isAdminRequest } from '@/lib/auth/admin';
import { listFieldReports } from '@/lib/field-reports';
import { recordHealthObservation, TreeHealthError } from '@/lib/api/tree-health';

export const runtime = 'nodejs';

export async function GET(request: Request): Promise<NextResponse> {
  if (!(await isAdminRequest())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const projectArea = new URL(request.url).searchParams.get('projectArea') ?? undefined;
  return NextResponse.json({ reports: listFieldReports({ projectArea }) });
}

function tokenMatches(header: string | null, expected: string): boolean {
  const supplied = header?.startsWith('Bearer ') ? header.slice('Bearer '.length) : '';
  const a = Buffer.from(supplied);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** POST /api/field-reports — ingest one authenticated field observation. */
export async function POST(request: Request): Promise<NextResponse> {
  const expected = process.env.FIELD_TEAM_API_TOKEN?.trim();
  if (!expected) {
    return NextResponse.json({ error: 'Field observations are not configured' }, { status: 503 });
  }
  if (!tokenMatches(request.headers.get('authorization'), expected)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const result = await recordHealthObservation(await request.json());
    return NextResponse.json(result, { status: 201 });
  } catch (error) {
    if (error instanceof TreeHealthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: 'Invalid field observation' }, { status: 400 });
  }
}
