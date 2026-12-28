import { NextResponse } from 'next/server';
import {
  addPooledProject,
  computeCollectiveBargainingTerms,
  getCooperative,
  loadCooperativeStoreFromDatabase,
  persistCooperativeToDatabase,
  recordCooperativePayout,
  removePooledProject,
} from '@/lib/api/cooperatives';
import {
  cooperativeErrorResponse,
  invalidJsonResponse,
  readJsonBody,
} from '@/lib/api/cooperatives-http';
import type { AddPooledProjectInput, RecordCooperativePayoutInput } from '@/lib/types/cooperative';

export const runtime = 'nodejs';

/**
 * GET /api/cooperatives/:id/pool
 *
 * Returns pooled projects, payout history and the current discount tier.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    await loadCooperativeStoreFromDatabase();
    const cooperative = getCooperative(id);
    return NextResponse.json({
      success: true,
      pooledProjects: cooperative.pooledProjects,
      pooledQuantityTons: cooperative.pooledProjects.reduce(
        (sum, item) => sum + item.quantityTons,
        0
      ),
      payouts: cooperative.payouts,
      terms: computeCollectiveBargainingTerms(id),
    });
  } catch (error) {
    return cooperativeErrorResponse(error);
  }
}

/**
 * POST /api/cooperatives/:id/pool
 *
 * Adds a marketplace project or records a confirmed incoming pool payout.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    await loadCooperativeStoreFromDatabase();
    const body = await readJsonBody<
      | (AddPooledProjectInput & { action?: undefined })
      | ({ action: 'record_payout' } & RecordCooperativePayoutInput)
    >(request);
    if (!body) return invalidJsonResponse();

    if (body.action === 'record_payout') {
      const payout = recordCooperativePayout(id, body);
      await persistCooperativeToDatabase(id);
      return NextResponse.json({ success: true, payout }, { status: 201 });
    }

    const pooled = await addPooledProject(id, body);
    await persistCooperativeToDatabase(id);
    return NextResponse.json(
      {
        success: true,
        pooledProject: pooled,
        terms: computeCollectiveBargainingTerms(id),
      },
      { status: 201 }
    );
  } catch (error) {
    return cooperativeErrorResponse(error);
  }
}

/**
 * DELETE /api/cooperatives/:id/pool?pooledProjectId=…&requesterId=…
 *
 * Withdraws a pooled contribution. Only the contributor or a cooperative
 * admin may remove a pooled project.
 */
export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    await loadCooperativeStoreFromDatabase();
    const { searchParams } = new URL(request.url);
    const pooledProjectId = searchParams.get('pooledProjectId');
    const requesterId = searchParams.get('requesterId') ?? undefined;

    if (!pooledProjectId) {
      return NextResponse.json(
        { success: false, error: 'pooledProjectId is required' },
        { status: 400 }
      );
    }

    const cooperative = removePooledProject(id, pooledProjectId, requesterId);
    await persistCooperativeToDatabase(id);
    return NextResponse.json({
      success: true,
      cooperative,
      terms: computeCollectiveBargainingTerms(id),
    });
  } catch (error) {
    return cooperativeErrorResponse(error);
  }
}
