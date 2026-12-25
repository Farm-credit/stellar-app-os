import { NextResponse } from 'next/server';
import { SeedDistributionError } from './service';

export function seedErrorResponse(error: unknown, scope: string): NextResponse {
  if (error instanceof SeedDistributionError) {
    return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
  }
  if (error instanceof SyntaxError) {
    return NextResponse.json(
      { error: 'Invalid JSON body.', code: 'invalid_json' },
      { status: 400 }
    );
  }
  console.error(`[${scope}] request failed`, error);
  return NextResponse.json(
    { error: 'Internal server error.', code: 'internal_error' },
    { status: 500 }
  );
}
