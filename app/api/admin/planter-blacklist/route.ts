import { NextResponse } from 'next/server';
import { isAdminRequest } from '@/lib/auth/admin';
import { BlacklistError } from '@/lib/planter-blacklist/errors';
import { listBlacklistFlags } from '@/lib/planter-blacklist/store';
import { recordBlacklistFlag } from '@/lib/planter-blacklist/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const isAdmin = await isAdminRequest();
  if (!isAdmin) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  try {
    const { searchParams } = new URL(request.url);
    const status = searchParams.get('status') as 'active' | 'reinstated' | null;
    const address = searchParams.get('address')?.trim() || undefined;
    const flags = await listBlacklistFlags({
      status: status === 'active' || status === 'reinstated' ? status : undefined,
      address,
      limit: 100,
    });
    return NextResponse.json({ flags, total: flags.length });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Failed to list blacklist flags' },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  const isAdmin = await isAdminRequest();
  if (!isAdmin) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON request body' }, { status: 400 });
  }

  try {
    const flag = await recordBlacklistFlag(body);
    return NextResponse.json({ success: true, flag }, { status: 201 });
  } catch (error) {
    if (error instanceof BlacklistError) {
      return NextResponse.json(
        { success: false, error: error.message, code: error.code },
        { status: error.status }
      );
    }
    return NextResponse.json(
      { success: false, error: error instanceof Error ? error.message : 'Failed to record flag' },
      { status: 500 }
    );
  }
}
