import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { isAdminRequest } from '@/lib/auth/admin';
import { prisma } from '@/lib/prisma';

export const dynamic = 'force-dynamic';

const DEFAULT_PAGE = 1;
const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;

const USER_ROLES = ['USER', 'ADMIN', 'MODERATOR'] as const;

const listQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(DEFAULT_PAGE),
  limit: z.coerce.number().int().min(1).max(MAX_LIMIT).default(DEFAULT_LIMIT),
  search: z.string().trim().max(200).optional(),
  role: z.enum(USER_ROLES).optional(),
});

const updateUserSchema = z
  .object({
    userId: z.string().trim().min(1).optional(),
    role: z.enum(USER_ROLES).optional(),
    suspended: z.boolean().optional(),
    reason: z.string().trim().max(500).optional(),
  })
  .refine((data) => data.role !== undefined || data.suspended !== undefined, {
    message: 'At least one of "role" or "suspended" must be provided',
  });

type UserRecord = {
  id: string;
  name: string | null;
  email: string | null;
  walletAddress: string | null;
  role: string;
  suspended: boolean;
  createdAt: Date;
  updatedAt: Date;
};

function serializeUser(user: UserRecord) {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    walletAddress: user.walletAddress,
    role: user.role,
    suspended: user.suspended,
    createdAt: user.createdAt.toISOString(),
    updatedAt: user.updatedAt.toISOString(),
  };
}

export async function GET(request: NextRequest) {
  if (!(await isAdminRequest(request))) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const searchParams = request.nextUrl.searchParams;
  const parsed = listQuerySchema.safeParse({
    page: searchParams.get('page') ?? undefined,
    limit: searchParams.get('limit') ?? undefined,
    search: searchParams.get('search') ?? undefined,
    role: searchParams.get('role') ?? undefined,
  });

  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Invalid query parameters', details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const { page, limit, search, role } = parsed.data;
  const skip = (page - 1) * limit;

  const where: Record<string, unknown> = {};

  if (role) {
    where.role = role;
  }

  if (search) {
    where.OR = [
      { name: { contains: search, mode: 'insensitive' } },
      { email: { contains: search, mode: 'insensitive' } },
      { walletAddress: { contains: search, mode: 'insensitive' } },
    ];
  }

  try {
    const [users, total] = await Promise.all([
      prisma.user.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
        select: {
          id: true,
          name: true,
          email: true,
          walletAddress: true,
          role: true,
          suspended: true,
          createdAt: true,
          updatedAt: true,
        },
      }),
      prisma.user.count({ where }),
    ]);

    return NextResponse.json({
      users: users.map(serializeUser),
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
    });
  } catch (error) {
    console.error('Failed to fetch admin users:', error);
    return NextResponse.json({ error: 'Failed to fetch users' }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest) {
  if (!(await isAdminRequest(request))) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const parsed = updateUserSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Invalid request body', details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const { userId, role, suspended, reason } = parsed.data;
  if (!userId) {
    return NextResponse.json({ error: 'userId is required' }, { status: 400 });
  }

  try {
    const existing = await prisma.user.findUnique({ where: { id: userId } });
    if (!existing) {
      return NextResponse.json({ error: 'User not found' }, { status: 404 });
    }

    const data: Record<string, unknown> = {};
    if (role !== undefined) data.role = role;
    if (suspended !== undefined) data.suspended = suspended;

    const updated = await prisma.user.update({
      where: { id: userId },
      data,
      select: {
        id: true,
        name: true,
        email: true,
        walletAddress: true,
        role: true,
        suspended: true,
        createdAt: true,
        updatedAt: true,
      },
    });

    const changes: Record<string, unknown> = {};
    if (role !== undefined && role !== existing.role) {
      changes.role = { from: existing.role, to: role };
    }
    if (suspended !== undefined && suspended !== existing.suspended) {
      changes.suspended = { from: existing.suspended, to: suspended };
    }

    await prisma.auditLog.create({
      data: {
        action: suspended !== undefined ? (suspended ? 'USER_SUSPENDED' : 'USER_UNSUSPENDED') : 'USER_ROLE_UPDATED',
        entityType: 'User',
        entityId: userId,
        metadata: {
          changes,
          reason: reason ?? null,
        },
      },
    });

    return NextResponse.json({ user: serializeUser(updated) });
  } catch (error) {
    console.error('Failed to update admin user:', error);
    return NextResponse.json({ error: 'Failed to update user' }, { status: 500 });
  }
}