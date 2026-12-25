import { NextResponse } from 'next/server';
import { isAdminRequest } from '@/lib/auth/admin';
import { auditLog } from '@/lib/audit';
import { deleteUserData, getAdminUser } from '@/lib/db/user';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface RouteContext {
  params: Promise<{ id: string }> | { id: string };
}

async function readReason(request: Request): Promise<string | null> {
  try {
    const body = (await request.json()) as { reason?: unknown };
    return typeof body.reason === 'string' && body.reason.trim().length > 0
      ? body.reason.trim().slice(0, 500)
      : null;
  } catch {
    return null;
  }
}

export async function DELETE(request: Request, context: RouteContext) {
  if (!(await isAdminRequest())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { id } = await context.params;
  if (!id?.trim()) {
    return NextResponse.json({ error: 'User ID is required' }, { status: 400 });
  }

  try {
    const existing = await getAdminUser(id);
    if (!existing) {
      return NextResponse.json({ error: 'User not found' }, { status: 404 });
    }

    const reason = await readReason(request);
    await deleteUserData(id);
    await auditLog({
      action: 'USER_DELETED',
      actorId: request.headers.get('x-admin-user') ?? 'admin',
      resource: `user:${id}`,
      details: { reason },
    });

    return NextResponse.json({ success: true, id });
  } catch (error) {
    console.error('[api/admin/users/[id]] Failed to delete user:', error);
    return NextResponse.json({ error: 'Failed to delete user' }, { status: 500 });
  }
}
