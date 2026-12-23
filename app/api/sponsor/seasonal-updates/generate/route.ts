/**
 * POST /api/sponsor/seasonal-updates/generate
 *
 * Generates seasonal tree update emails for the trees the field team just
 * submitted data for, limited to sponsors whose cadence is due (#1628).
 * Omit `treeIds` to sweep every sponsored tree — the daily worker does this.
 *
 * Requires `Authorization: Bearer <SEASONAL_UPDATE_CRON_SECRET>`.
 */
import { timingSafeEqual } from 'node:crypto';
import { type NextRequest, NextResponse } from 'next/server';
import { notifySeasonalUpdatesForFieldSubmission } from '@/lib/sponsorship/seasonal-update';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function tokenMatches(header: string | null, expected: string): boolean {
  const supplied = header?.startsWith('Bearer ') ? header.slice('Bearer '.length) : '';
  const a = Buffer.from(supplied);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

function parseTreeIds(value: unknown): string[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) throw new Error('treeIds must be an array of tree ids');
  const ids = value.map((id) => (typeof id === 'string' ? id.trim() : ''));
  if (ids.some((id) => !id)) throw new Error('treeIds must be an array of tree ids');
  return ids;
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const secret = process.env.SEASONAL_UPDATE_CRON_SECRET?.trim();
  if (!secret) {
    return NextResponse.json({ error: 'Seasonal updates are not configured' }, { status: 503 });
  }
  if (!tokenMatches(request.headers.get('authorization'), secret)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const body = (await request.json().catch(() => ({}))) as { treeIds?: unknown };
  let treeIds: string[] | undefined;
  try {
    treeIds = parseTreeIds(body.treeIds);
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Invalid request body' },
      { status: 400 }
    );
  }

  const summary = await notifySeasonalUpdatesForFieldSubmission({ treeIds });
  return NextResponse.json(summary);
}
