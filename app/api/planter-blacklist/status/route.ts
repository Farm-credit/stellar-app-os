import { NextResponse } from 'next/server';
import { stellarAddressSchema } from '@/lib/planter-blacklist/schemas';
import { BlacklistError } from '@/lib/planter-blacklist/errors';
import { lookupBlacklistStatus } from '@/lib/planter-blacklist/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const address = searchParams.get('address')?.trim();
    if (!address) {
      return NextResponse.json(
        { error: 'address query parameter is required' },
        { status: 400 }
      );
    }
    const parsed = stellarAddressSchema.safeParse(address);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Invalid Stellar address', details: parsed.error.issues[0]?.message },
        { status: 400 }
      );
    }

    const status = await lookupBlacklistStatus(parsed.data);
    return NextResponse.json(status, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    if (error instanceof BlacklistError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    }
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Failed to check blacklist status' },
      { status: 500 }
    );
  }
}
