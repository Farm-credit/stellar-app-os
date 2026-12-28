import { NextResponse } from 'next/server';
import { z } from 'zod';
import { applyCreditInventoryChange } from '@/lib/credits/inventory';
import logger from '@/lib/logger';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const InventoryChangeSchema = z.object({
  projectId: z.string().trim().min(1).max(128),
  quantity: z.coerce.number().finite().positive().max(1_000_000_000),
  transactionHash: z.string().trim().min(8).max(128),
  type: z.enum(['purchase', 'retirement']),
});

export async function POST(request: Request) {
  let payload: unknown;
  try {
    payload = await request.json();
  } catch {
    return NextResponse.json(
      { error: 'Invalid JSON body' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  const parsed = InventoryChangeSchema.safeParse(payload);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Invalid inventory change', details: parsed.error.flatten() },
      { status: 400, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  try {
    const result = await applyCreditInventoryChange(parsed.data);
    return NextResponse.json(
      {
        applied: result.applied,
        projectId: parsed.data.projectId,
        type: parsed.data.type,
        quantity: parsed.data.quantity,
        project: result.project,
      },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (error) {
    if ((error as { code?: string })?.code === 'PROJECT_NOT_FOUND') {
      return NextResponse.json(
        { error: 'Carbon project not found' },
        { status: 404, headers: { 'Cache-Control': 'no-store' } }
      );
    }
    logger.error('[api:credits:inventory] Failed to update project inventory', { error });
    return NextResponse.json(
      { error: 'Failed to update credit inventory' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } }
    );
  }
}
