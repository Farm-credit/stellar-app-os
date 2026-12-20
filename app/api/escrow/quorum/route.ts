import { NextResponse } from 'next/server';
import {
  approveMilestoneWithQuorum,
  getMilestoneQuorum,
  MilestoneQuorumError,
} from '@/lib/escrow/milestone-quorum';

export const runtime = 'nodejs';

export function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const projectId = params.get('projectId')?.trim();
  const milestoneId = Number(params.get('milestoneId') ?? 1);
  if (!projectId || !Number.isInteger(milestoneId) || milestoneId < 1) {
    return NextResponse.json(
      { error: 'projectId and a positive milestoneId are required' },
      { status: 400 }
    );
  }
  const quorum = getMilestoneQuorum(projectId, milestoneId);
  if (!quorum) return NextResponse.json({ error: 'Quorum not found' }, { status: 404 });
  return NextResponse.json({ quorum });
}

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const quorum = approveMilestoneWithQuorum(body);
    return NextResponse.json(
      { quorum },
      { status: quorum.status === 'quorum_reached' ? 200 : 202 }
    );
  } catch (error) {
    if (error instanceof MilestoneQuorumError) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: error.code === 'duplicate_approval' ? 409 : 400 }
      );
    }
    return NextResponse.json({ error: 'Unable to record verifier approval' }, { status: 500 });
  }
}
