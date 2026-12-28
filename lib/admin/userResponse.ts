import type { AdminUserActivityEntry, AdminUserAuditEntry, AdminUserStatus } from '@/lib/types/adminUser';
import type { AdminUserRecord } from '@/lib/db/user';

export interface SerializedAdminUser {
  id: string;
  email: string;
  name: string | null;
  walletAddress: string;
  role: string;
  status: AdminUserStatus;
  suspended: boolean;
  suspensionReason: string | null;
  suspendedAt: string | null;
  createdAt: string;
  updatedAt: string;
  joinedAt: string;
  lastActiveAt: string;
  lastLoginAt: string | null;
  totalDonations: number;
  totalCredits: number;
  activityLog: AdminUserActivityEntry[];
  auditLog: AdminUserAuditEntry[];
}

type UserRecordLike = AdminUserRecord & {
  status?: string;
  totalDonations?: number | string;
  totalCredits?: number | string;
  activityLog?: AdminUserActivityEntry[];
  auditLog?: AdminUserAuditEntry[];
  lastLoginAt?: Date | string | null;
};

function toIso(value: Date | string | null | undefined, fallback: string): string {
  if (!value) return fallback;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? fallback : date.toISOString();
}

function toNumber(value: number | string | undefined): number {
  if (value === undefined || value === null) return 0;
  const num = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(num) ? num : 0;
}

export function serializeAdminUser(record: UserRecordLike): SerializedAdminUser {
  const createdAt = toIso(record.createdAt, new Date().toISOString());
  const updatedAt = toIso(record.updatedAt, createdAt);
  const status: AdminUserStatus = record.suspended
    ? 'Suspended'
    : record.status === 'Deleted'
      ? 'Deleted'
      : 'Active';

  return {
    id: record.id,
    email: record.email ?? '',
    name: record.name ?? null,
    walletAddress: record.walletAddress ?? '',
    role: String(record.role ?? 'user').toLowerCase(),
    status,
    suspended: Boolean(record.suspended),
    suspensionReason: record.suspensionReason ?? null,
    suspendedAt: record.suspendedAt ? toIso(record.suspendedAt, createdAt) : null,
    createdAt,
    updatedAt,
    joinedAt: createdAt,
    lastActiveAt: toIso(record.lastActiveAt ?? record.updatedAt ?? record.createdAt, createdAt),
    lastLoginAt: record.lastLoginAt ? toIso(record.lastLoginAt, createdAt) : null,
    totalDonations: toNumber(record.totalDonations),
    totalCredits: toNumber(record.totalCredits),
    activityLog: Array.isArray(record.activityLog) ? record.activityLog : [],
    auditLog: Array.isArray(record.auditLog) ? record.auditLog : [],
  };
}
