import { NextResponse } from 'next/server';
import {
  addMember,
  loadCooperativeStoreFromDatabase,
  persistCooperativeToDatabase,
  getCooperative,
  removeMember,
  setCooperativeMemberShares,
} from '@/lib/api/cooperatives';
import {
  cooperativeErrorResponse,
  invalidJsonResponse,
  readJsonBody,
} from '@/lib/api/cooperatives-http';
import type { AddMemberInput, CooperativeMemberShareInput } from '@/lib/types/cooperative';

export const runtime = 'nodejs';

/**
 * GET /api/cooperatives/:id/members
 *
 * Lists member wallets, payout shares and pooled contributions.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    await loadCooperativeStoreFromDatabase();
    const cooperative = getCooperative(id);
    return NextResponse.json({
      success: true,
      memberCount: cooperative.members.length,
      members: cooperative.members,
    });
  } catch (error) {
    return cooperativeErrorResponse(error);
  }
}

/**
 * POST /api/cooperatives/:id/members
 *
 * Invites/adds a farmer to the cooperative.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    await loadCooperativeStoreFromDatabase();
    const body = await readJsonBody<AddMemberInput & { requesterId?: string }>(request);
    if (!body) return invalidJsonResponse();
    if (!body.requesterId?.trim()) {
      return NextResponse.json(
        { success: false, error: 'requesterId is required' },
        { status: 400 }
      );
    }

    const cooperative = addMember(id, body, body.requesterId);
    await persistCooperativeToDatabase(id);
    return NextResponse.json(
      {
        success: true,
        member: cooperative.members.find((member) => member.userId === body.userId?.trim()),
        memberCount: cooperative.members.length,
        cooperative,
      },
      { status: 201 }
    );
  } catch (error) {
    return cooperativeErrorResponse(error);
  }
}

/**
 * PUT /api/cooperatives/:id/members
 *
 * Updates all member wallets and payout weights atomically.
 */
export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    await loadCooperativeStoreFromDatabase();
    const body = await readJsonBody<{
      requesterId?: string;
      shares?: CooperativeMemberShareInput[];
    }>(request);
    if (!body) return invalidJsonResponse();
    if (!body.requesterId?.trim() || !Array.isArray(body.shares)) {
      return NextResponse.json(
        { success: false, error: 'requesterId and shares are required' },
        { status: 400 }
      );
    }

    const cooperative = setCooperativeMemberShares(id, body.requesterId, body.shares);
    await persistCooperativeToDatabase(id);
    return NextResponse.json({ success: true, cooperative, members: cooperative.members });
  } catch (error) {
    return cooperativeErrorResponse(error);
  }
}

/**
 * DELETE /api/cooperatives/:id/members?memberId=… (or `{ "memberId": "…" }`)
 *
 * Removes a member. The founder cannot be removed and members with pooled
 * contributions must withdraw those projects first.
 */
export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    await loadCooperativeStoreFromDatabase();
    const { searchParams } = new URL(request.url);

    let memberId = searchParams.get('memberId') ?? undefined;
    let requesterId = searchParams.get('requesterId') ?? undefined;
    if (!memberId) {
      const body = await readJsonBody<{ memberId?: string; requesterId?: string }>(request);
      memberId = body?.memberId;
      requesterId = body?.requesterId;
    }
    if (!memberId || !requesterId) {
      return NextResponse.json(
        { success: false, error: 'memberId and requesterId are required' },
        { status: 400 }
      );
    }

    const cooperative = removeMember(id, memberId, requesterId);
    await persistCooperativeToDatabase(id);
    return NextResponse.json({ success: true, cooperative });
  } catch (error) {
    return cooperativeErrorResponse(error);
  }
}
