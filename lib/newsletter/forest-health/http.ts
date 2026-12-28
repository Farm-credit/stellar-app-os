/** Shared helpers for the forest health newsletter API routes (#1703). */
import { NextResponse } from 'next/server';
import type { ZodError } from 'zod';
import { NewsletterConflictError } from './store';

export const NO_STORE = { 'Cache-Control': 'private, no-store' };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const isUuid = (value: string): boolean => UUID.test(value);

export const forbidden = () =>
  NextResponse.json({ error: 'Forbidden' }, { status: 403, headers: NO_STORE });

export const notFound = () =>
  NextResponse.json({ error: 'Newsletter not found' }, { status: 404, headers: NO_STORE });

export function invalid(error: ZodError) {
  return NextResponse.json(
    { error: error.issues[0]?.message ?? 'Invalid request', issues: error.issues },
    { status: 400, headers: NO_STORE }
  );
}

export function failure(error: unknown, fallback: string) {
  if (error instanceof NewsletterConflictError) {
    return NextResponse.json({ error: error.message }, { status: 409, headers: NO_STORE });
  }
  return NextResponse.json({ error: fallback }, { status: 503, headers: NO_STORE });
}
