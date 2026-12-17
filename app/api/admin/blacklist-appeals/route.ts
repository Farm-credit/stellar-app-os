import { NextResponse } from 'next/server';
import { isAdminRequest } from '@/lib/auth/admin';
import { BlacklistError } from '@/lib/planter-blacklist/errors';
import { listAppealsForAdmin } from '@/lib/planter-blacklist/service';
import type { AppealStatus } from '@/lib/planter-blacklist/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const VALID_STATUSES = new Set<AppealStatus | 'all'>([
  'all',
  'pending',
  'under_review',
  'reinstated',
  'upheld',
  'withdrawn',
]);

export async function GET(request: Request) {
  const isAdmin = await isAdminRequest();
  if (!isAdmin) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const { searchParams } = new URL(request.url);
    const rawStatus = (searchParams.get('status') || 'all') as AppealStatus | 'all';
    const status = VALID_STATUSES.has(rawStatus) ? rawStatus : 'all';
    const search = searchParams.get('search')?.trim() || undefined;

    const appeals = await listAppealsForAdmin({ status, search });
    const summary = {
      total: appeals.length,
      pending: appeals.filter((a) => a.status === 'pending').length,
      underReview: appeals.filter((a) => a.status === 'under_review').length,
      reinstated: appeals.filter((a) => a.status === 'reinstated').length,
      upheld: appeals.filter((a) => a.status === 'upheld').length,
    };

    return NextResponse.json(
      { appeals, summary },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (error) {
    if (error instanceof BlacklistError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Failed to load appeals' },
      { status: 500 }
    );
  }
}
