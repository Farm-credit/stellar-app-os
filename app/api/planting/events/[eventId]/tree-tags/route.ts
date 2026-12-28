import { type NextRequest, NextResponse } from 'next/server';
import { getPool } from '@/lib/db/client';
import { eventIdSchema, treeTagActionSchema, treeTagSchema } from '@/lib/volunteers/schema';
import { createTreeTag, listTreeTags, retryTreeTagRegistration } from '@/lib/volunteers/service';
import { volunteerWallet, volunteerResponse } from '@/lib/volunteers/auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
type Context = { params: Promise<{ eventId: string }> };

/** Tree tags are part of the public planting-day record. */
export async function GET(request: NextRequest, context: Context) {
  try {
    const id = eventIdSchema.parse((await context.params).eventId);
    return NextResponse.json({ treeTags: await listTreeTags(getPool(), id) });
  } catch (error) {
    return volunteerResponse(error);
  }
}

/** Coordinator generates a unique tree asset ID and registers it on Soroban. */
export async function POST(request: NextRequest, context: Context) {
  try {
    const wallet = await volunteerWallet(request);
    const id = eventIdSchema.parse((await context.params).eventId);
    const input = treeTagSchema.parse(await request.json());
    return NextResponse.json(
      { treeTag: await createTreeTag(getPool(), id, wallet, input) },
      { status: 201 }
    );
  } catch (error) {
    return volunteerResponse(error);
  }
}

/** Retries on-chain registration for a tree tag that failed or is pending. */
export async function PATCH(request: NextRequest, context: Context) {
  try {
    const wallet = await volunteerWallet(request);
    const id = eventIdSchema.parse((await context.params).eventId);
    const input = treeTagActionSchema.parse(await request.json());
    return NextResponse.json({
      treeTag: await retryTreeTagRegistration(getPool(), id, wallet, input.tagId),
    });
  } catch (error) {
    return volunteerResponse(error);
  }
}
