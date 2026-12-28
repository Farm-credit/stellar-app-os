/**
 * Sponsor cadence for seasonal tree updates (#1628).
 * GET/PUT /api/sponsor/seasonal-updates/preferences?email=...
 *
 * Sponsors pick quarterly (default), twice-yearly, annual or opt out
 * (`off`). Storage is in-process, like the rest of the demo sponsor settings;
 * swap the preference map for a database table without changing the route.
 */
import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { z } from 'zod';
import {
  getSeasonalUpdatePreference,
  setSeasonalUpdatePreference,
} from '@/lib/sponsorship/seasonal-update';
import {
  SEASONAL_UPDATE_FREQUENCIES,
  type SeasonalUpdatePreference,
} from '@/lib/sponsorship/seasonal-update-schema';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NO_STORE = { 'Cache-Control': 'private, no-store' };

const emailSchema = z.email().max(254);

const preferenceRequestSchema = z
  .object({
    email: emailSchema,
    frequency: z.enum(SEASONAL_UPDATE_FREQUENCIES),
  })
  .strict();

const badRequest = (message: string) =>
  NextResponse.json({ error: message }, { status: 400, headers: NO_STORE });

export function GET(request: NextRequest) {
  const parsed = emailSchema.safeParse(request.nextUrl.searchParams.get('email') ?? '');
  if (!parsed.success) return badRequest('A valid sponsor email is required.');

  return NextResponse.json(
    { preference: getSeasonalUpdatePreference(parsed.data) },
    { headers: NO_STORE }
  );
}

export async function PUT(request: NextRequest) {
  const parsed = preferenceRequestSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return badRequest(parsed.error.issues[0]?.message ?? 'Invalid seasonal update preferences.');
  }

  const preference: SeasonalUpdatePreference = setSeasonalUpdatePreference(
    parsed.data.email,
    parsed.data.frequency
  );
  return NextResponse.json({ preference }, { headers: NO_STORE });
}
