/**
 * User data access (recreated — module was lost in a bad merge on main).
 */

import { getPool } from '@/lib/db/client';

export interface UserData {
  id: string;
  email: string | null;
  name: string | null;
  walletAddress: string | null;
  createdAt: Date;
}

export type AdminUserRole = 'user' | 'admin' | 'moderator';

export interface AdminUserRecord {
  id: string;
  email: string | null;
  name: string | null;
  walletAddress: string | null;
  role: AdminUserRole;
  suspended: boolean;
  suspensionReason: string | null;
  suspendedAt: Date | null;
  lastActiveAt?: Date | null;
  createdAt: Date;
  updatedAt: Date | null;
}

export interface ListUsersParams {
  page?: number;
  limit?: number;
  search?: string;
  role?: AdminUserRole | null;
}

export interface ListUsersResult {
  users: AdminUserRecord[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

const DEFAULT_PAGE = 1;
const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;

const ADMIN_USER_COLUMNS = `
  id,
  email,
  name,
  wallet_address AS "walletAddress",
  role,
  suspended,
  suspension_reason AS "suspensionReason",
  suspended_at AS "suspendedAt",
  last_active_at AS "lastActiveAt",
  created_at AS "createdAt",
  updated_at AS "updatedAt"
`;

function normalizePositiveInt(value: number | undefined, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  const int = Math.floor(value);
  return int > 0 ? int : fallback;
}

export async function getUserData(userId: string): Promise<UserData | null> {
  const pool = getPool();
  const result = await pool.query(
    `SELECT id, email, name, wallet_address AS "walletAddress", created_at AS "createdAt"
     FROM users WHERE id = $1`,
    [userId]
  );
  return (result.rows[0] as UserData | undefined) ?? null;
}

export async function deleteUserData(userId: string): Promise<void> {
  const pool = getPool();
  await pool.query('DELETE FROM users WHERE id = $1', [userId]);
}

export async function listUsers(params: ListUsersParams = {}): Promise<ListUsersResult> {
  const pool = getPool();

  const page = normalizePositiveInt(params.page, DEFAULT_PAGE);
  const limit = Math.min(normalizePositiveInt(params.limit, DEFAULT_LIMIT), MAX_LIMIT);
  const offset = (page - 1) * limit;

  const conditions: string[] = [];
  const values: unknown[] = [];

  const search = params.search?.trim();
  if (search) {
    values.push(`%${search}%`);
    const idx = values.length;
    conditions.push(
      `(email ILIKE $${idx} OR name ILIKE $${idx} OR wallet_address ILIKE $${idx} OR id::text ILIKE $${idx})`
    );
  }

  if (params.role) {
    values.push(params.role);
    conditions.push(`role = $${values.length}`);
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

  const countResult = await pool.query(
    `SELECT COUNT(*)::int AS total FROM users ${whereClause}`,
    values
  );
  const total = Number(countResult.rows[0]?.total ?? 0);

  const listValues = [...values, limit, offset];
  const limitIdx = listValues.length - 1;
  const offsetIdx = listValues.length;

  const rowsResult = await pool.query(
    `SELECT ${ADMIN_USER_COLUMNS}
     FROM users
     ${whereClause}
     ORDER BY created_at DESC, id ASC
     LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
    listValues
  );

  const users = rowsResult.rows as AdminUserRecord[];

  return {
    users,
    total,
    page,
    limit,
    totalPages: total === 0 ? 0 : Math.ceil(total / limit),
  };
}

export async function getAdminUser(userId: string): Promise<AdminUserRecord | null> {
  const pool = getPool();
  const result = await pool.query(
    `SELECT ${ADMIN_USER_COLUMNS} FROM users WHERE id = $1`,
    [userId]
  );
  return (result.rows[0] as AdminUserRecord | undefined) ?? null;
}

export async function updateUserRole(
  userId: string,
  role: AdminUserRole
): Promise<AdminUserRecord | null> {
  const pool = getPool();
  const result = await pool.query(
    `UPDATE users
     SET role = $2, updated_at = NOW()
     WHERE id = $1
     RETURNING ${ADMIN_USER_COLUMNS}`,
    [userId, role]
  );
  return (result.rows[0] as AdminUserRecord | undefined) ?? null;
}

export async function suspendUser(
  userId: string,
  reason: string | null = null
): Promise<AdminUserRecord | null> {
  const pool = getPool();
  const result = await pool.query(
    `UPDATE users
     SET suspended = TRUE,
         suspension_reason = $2,
         suspended_at = NOW(),
         updated_at = NOW()
     WHERE id = $1
     RETURNING ${ADMIN_USER_COLUMNS}`,
    [userId, reason]
  );
  return (result.rows[0] as AdminUserRecord | undefined) ?? null;
}

export async function unsuspendUser(userId: string): Promise<AdminUserRecord | null> {
  const pool = getPool();
  const result = await pool.query(
    `UPDATE users
     SET suspended = FALSE,
         suspension_reason = NULL,
         suspended_at = NULL,
         updated_at = NOW()
     WHERE id = $1
     RETURNING ${ADMIN_USER_COLUMNS}`,
    [userId]
  );
  return (result.rows[0] as AdminUserRecord | undefined) ?? null;
}