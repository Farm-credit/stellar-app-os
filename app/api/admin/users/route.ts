import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { isAdminRequest } from '@/lib/auth/admin';
import { auditLog } from '@/lib/audit';
import {
  listUsers,
  suspendUser,
  unsuspendUser,
  updateUserRole,
  type AdminUserRecord,
  type AdminUserRole,
} from '@/lib/db/user';
import { serializeAdminUser } from '@/lib/admin/userResponse';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const DEFAULT_PAGE = 1;
const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;

const roleSchema = z.preprocess((value) => {
  if (typeof value !== 'string') return value;
  const normalized = value.trim().toLowerCase();
  return normalized === '' || normalized === 'all' ? undefined : normalized;
}, z.enum(['user', 'admin', 'moderator']).optional());

const listQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(DEFAULT_PAGE),
  limit: z.coerce.number().int().min(1).max(MAX_LIMIT).optional(),
  pageSize: z.coerce.number().int().min(1).max(MAX_LIMIT).optional(),
  search: z.string().trim().max(200).optional(),
  role: roleSchema,
});

const updateBodySchema = z.object({
  userId: z.string().trim().min(1).optional(),
  id: z.string().trim().min(1).optional(),
  action: z.string().trim().max(40).optional(),
  role: roleSchema,
  suspended: z.boolean().optional(),
  reason: z.string().trim().max(500).optional(),
});

function actorFromRequest(request: Request): string {
  return (
    request.headers.get('x-admin-user') ??
    request.headers.get('x-admin-id') ??
    request.headers.get('x-user-id') ??
    'admin'
  );
}

export async function GET(request: NextRequest | Request) {
  if (!(await isAdminRequest())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const searchParams = new URL(request.url).searchParams;
  const parsed = listQuerySchema.safeParse({
    page: searchParams.get('page') ?? undefined,
    limit: searchParams.get('limit') ?? undefined,
    pageSize: searchParams.get('pageSize') ?? undefined,
    search: searchParams.get('search') ?? undefined,
    role: searchParams.get('role') ?? undefined,
  });

  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Invalid query parameters', details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const page = parsed.data.page;
  const limit = parsed.data.pageSize ?? parsed.data.limit ?? DEFAULT_LIMIT;
  const search = parsed.data.search;
  const role = parsed.data.role as AdminUserRole | undefined;

  try {
    const result = await listUsers({
      page,
      limit,
      search: search || undefined,
      role: role ?? null,
    });
    const users = (result.users ?? []).map(serializeAdminUser);
    const total = Number(result.total ?? users.length);
    const resolvedPage = Number(result.page ?? page);
    const resolvedLimit = Number(result.limit ?? limit);
    const totalPages =
      result.totalPages ?? (total === 0 ? 0 : Math.ceil(total / Math.max(resolvedLimit, 1)));

    return NextResponse.json({
      users,
      total,
      page: resolvedPage,
      pageSize: resolvedLimit,
      limit: resolvedLimit,
      totalPages,
      pagination: {
        page: resolvedPage,
        limit: resolvedLimit,
        pageSize: resolvedLimit,
        total,
        totalPages,
      },
    });
  } catch (error) {
    console.error('[api/admin/users] Failed to list users:', error);
    return NextResponse.json({ error: 'Failed to fetch users' }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest | Request) {
  if (!(await isAdminRequest())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const parsed = updateBodySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Invalid request body', details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const userId = parsed.data.userId ?? parsed.data.id;
  if (!userId) {
    return NextResponse.json({ error: 'userId is required' }, { status: 400 });
  }

  const action = parsed.data.action?.toLowerCase();
  const role = parsed.data.role as AdminUserRole | undefined;
  const hasRoleChange = action === 'role' || role !== undefined;

  let targetSuspended: boolean | undefined = parsed.data.suspended;
  if (targetSuspended === undefined) {
    if (action === 'suspend') targetSuspended = true;
    else if (action === 'unsuspend' || action === 'reinstate') targetSuspended = false;
  }

  if (hasRoleChange && !role) {
    return NextResponse.json({ error: 'role is required when action is "role"' }, { status: 400 });
  }
  if (!hasRoleChange && targetSuspended === undefined) {
    return NextResponse.json(
      { error: 'At least one of "role" or "suspended" must be provided' },
      { status: 400 }
    );
  }

  const actorId = actorFromRequest(request);

  try {
    let updated: AdminUserRecord | null = null;

    if (role) {
      updated = await updateUserRole(userId, role);
      if (!updated) {
        return NextResponse.json({ error: 'User not found' }, { status: 404 });
      }
      await auditLog({
        action: 'USER_ROLE_UPDATED',
        actorId,
        resource: `user:${userId}`,
        details: { role, reason: parsed.data.reason ?? null },
      });
    }

    if (targetSuspended !== undefined) {
      updated = targetSuspended
        ? await suspendUser(userId, parsed.data.reason ?? null)
        : await unsuspendUser(userId);
      if (!updated) {
        return NextResponse.json({ error: 'User not found' }, { status: 404 });
      }
      await auditLog({
        action: targetSuspended ? 'USER_SUSPENDED' : 'USER_UNSUSPENDED',
        actorId,
        resource: `user:${userId}`,
        details: {
          suspended: targetSuspended,
          reason: parsed.data.reason ?? null,
        },
      });
    }

    if (!updated) {
      return NextResponse.json({ error: 'User not found' }, { status: 404 });
    }

    return NextResponse.json({ user: serializeAdminUser(updated) });
  } catch (error) {
    console.error('[api/admin/users] Failed to update user:', error);
    return NextResponse.json({ error: 'Failed to update user' }, { status: 500 });
  }
}
