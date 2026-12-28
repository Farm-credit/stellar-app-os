import { NextResponse } from 'next/server';
import { isAdminRequest } from '@/lib/auth/admin';
import { auditLog } from '@/lib/audit';
import { getAdminUser } from '@/lib/db/user';
import { serializeAdminUser } from '@/lib/admin/userResponse';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface RouteContext {
  params: Promise<{ id: string }> | { id: string };
}

export async function POST(request: Request, context: RouteContext) {
  if (!(await isAdminRequest())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { id } = await context.params;
  if (!id?.trim()) {
    return NextResponse.json({ error: 'User ID is required' }, { status: 400 });
  }

  try {
    const user = await getAdminUser(id);
    if (!user) {
      return NextResponse.json({ error: 'User not found' }, { status: 404 });
    }

    await auditLog({
      action: 'USER_DATA_EXPORTED',
      actorId: request.headers.get('x-admin-user') ?? 'admin',
      resource: `user:${id}`,
    });

    const payload = {
      exportedAt: new Date().toISOString(),
      user: serializeAdminUser(user),
    };

    return NextResponse.json(payload, {
      status: 200,
      headers: {
        'Content-Disposition': `attachment; filename="user-${id}-export.json"`,
        'Cache-Control': 'no-store',
      },
    });
  } catch (error) {
    console.error('[api/admin/users/[id]/export] Failed to export user:', error);
    return NextResponse.json({ error: 'Failed to export user' }, { status: 500 });
  }
}

export async function GET(request: Request, context: RouteContext) {
  return POST(request, context);
}
