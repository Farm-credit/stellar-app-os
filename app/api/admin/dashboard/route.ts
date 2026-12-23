import { NextRequest, NextResponse } from 'next/server';
import { isAdminRequest } from '@/lib/auth/admin';
import { getPool } from '@/lib/db';

export const dynamic = 'force-dynamic';

export interface DashboardKpi {
  totalUsers: number;
  activeProjects: number;
  creditsIssued: number;
  revenue: number;
  pendingVerifications: number;
}

export interface TrendPoint {
  date: string;
  users: number;
  projects: number;
  revenue: number;
}

export interface RecentActivityItem {
  id: string;
  type: string;
  description: string;
  actor: string | null;
  createdAt: string;
}

export interface AdminDashboardPayload {
  kpis: DashboardKpi;
  trends: TrendPoint[];
  recentActivity: RecentActivityItem[];
}

function toNumber(value: unknown): number {
  if (value === null || value === undefined) return 0;
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : 0;
}

function toIsoString(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'string') {
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? value : parsed.toISOString();
  }
  return new Date().toISOString();
}

export async function GET(request: NextRequest) {
  if (!(await isAdminRequest(request))) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const pool = getPool();

  try {
    const [
      usersResult,
      projectsResult,
      creditsResult,
      revenueResult,
      verificationsResult,
      trendsResult,
      activityResult,
    ] = await Promise.all([
      pool.query<{ count: string }>('SELECT COUNT(*)::text AS count FROM users'),
      pool.query<{ count: string }>(
        `SELECT COUNT(*)::text AS count FROM projects WHERE status = 'active'`,
      ),
      pool.query<{ total: string | null }>(
        'SELECT COALESCE(SUM(amount), 0)::text AS total FROM credit_transactions',
      ),
      pool.query<{ total: string | null }>(
        `SELECT COALESCE(SUM(amount), 0)::text AS total FROM payments WHERE status = 'succeeded'`,
      ),
      pool.query<{ count: string }>(
        `SELECT COUNT(*)::text AS count FROM verifications WHERE status = 'pending'`,
      ),
      pool.query<{
        day: Date | string;
        users: string;
        projects: string;
        revenue: string | null;
      }>(
        `WITH days AS (
           SELECT generate_series(
             (CURRENT_DATE - INTERVAL '29 days')::date,
             CURRENT_DATE,
             INTERVAL '1 day'
           )::date AS day
         )
         SELECT
           d.day,
           COALESCE(u.count, 0)::text AS users,
           COALESCE(p.count, 0)::text AS projects,
           COALESCE(r.total, 0)::text AS revenue
         FROM days d
         LEFT JOIN (
           SELECT created_at::date AS day, COUNT(*) AS count
           FROM users
           WHERE created_at >= CURRENT_DATE - INTERVAL '29 days'
           GROUP BY created_at::date
         ) u ON u.day = d.day
         LEFT JOIN (
           SELECT created_at::date AS day, COUNT(*) AS count
           FROM projects
           WHERE created_at >= CURRENT_DATE - INTERVAL '29 days'
           GROUP BY created_at::date
         ) p ON p.day = d.day
         LEFT JOIN (
           SELECT created_at::date AS day, SUM(amount) AS total
           FROM payments
           WHERE status = 'succeeded'
             AND created_at >= CURRENT_DATE - INTERVAL '29 days'
           GROUP BY created_at::date
         ) r ON r.day = d.day
         ORDER BY d.day ASC`,
      ),
      pool.query<{
        id: string;
        type: string;
        description: string;
        actor: string | null;
        created_at: Date | string;
      }>(
        `SELECT id, type, description, actor, created_at
         FROM admin_activity_log
         ORDER BY created_at DESC
         LIMIT 20`,
      ),
    ]);

    const payload: AdminDashboardPayload = {
      kpis: {
        totalUsers: toNumber(usersResult.rows[0]?.count),
        activeProjects: toNumber(projectsResult.rows[0]?.count),
        creditsIssued: toNumber(creditsResult.rows[0]?.total),
        revenue: toNumber(revenueResult.rows[0]?.total),
        pendingVerifications: toNumber(verificationsResult.rows[0]?.count),
      },
      trends: trendsResult.rows.map((row) => ({
        date: toIsoString(row.day).slice(0, 10),
        users: toNumber(row.users),
        projects: toNumber(row.projects),
        revenue: toNumber(row.revenue),
      })),
      recentActivity: activityResult.rows.map((row) => ({
        id: String(row.id),
        type: row.type,
        description: row.description,
        actor: row.actor ?? null,
        createdAt: toIsoString(row.created_at),
      })),
    };

    return NextResponse.json(payload, { status: 200 });
  } catch (error) {
    console.error('[api/admin/dashboard] Failed to load dashboard data:', error);
    return NextResponse.json(
      { error: 'Failed to load admin dashboard data' },
      { status: 500 },
    );
  }
}