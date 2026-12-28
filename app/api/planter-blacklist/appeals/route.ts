import { NextResponse } from 'next/server';
import { BlacklistError } from '@/lib/planter-blacklist/errors';
import { submitBlacklistAppeal } from '@/lib/planter-blacklist/service';

export const runtime = 'nodejs';

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON request body' }, { status: 400 });
  }

  try {
    const appeal = await submitBlacklistAppeal(body);
    return NextResponse.json(
      {
        success: true,
        appeal,
        message:
          'Your appeal has been submitted. Governance reviewers will notify you after reviewing the evidence.',
      },
      { status: 201 }
    );
  } catch (error) {
    if (error instanceof BlacklistError) {
      return NextResponse.json(
        { success: false, error: error.message, code: error.code },
        { status: error.status }
      );
    }
    return NextResponse.json(
      {
        success: false,
        error: error instanceof Error ? error.message : 'Failed to submit appeal',
      },
      { status: 500 }
    );
  }
}
