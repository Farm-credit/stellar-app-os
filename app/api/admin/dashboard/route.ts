import { NextResponse } from 'next/server';
import { isAdminRequest } from '@/lib/auth/admin';
import { getAdminDashboardData } from '@/lib/api/admin/dashboard';
import { getPool } from '@/lib/db/client';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function toNumber(value: unknown): number {
  if (value === null || value === undefined) return 0;
  const num = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(num) ? num : 0;
}

async function countUsers(): Promise<number> {
  try {
    const result = await getPool().query<{ total?: string | number; count?: string | number }>(
      'SELECT COUNT(*)::int AS total FROM users'
    );
    const row = result.rows[0];
    return toNumber(row?.total ?? row?.count ?? 0);
  } catch (error) {
    console.error('[api/admin/dashboard] Failed to count users:', error);
    return 0;
  }
}

export async function GET() {
  if (!(await isAdminRequest())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const [dashboard, totalUsers] = await Promise.all([getAdminDashboardData(), countUsers()]);
    const { metrics } = dashboard;

    return NextResponse.json(
      {
        metrics,
        kpis: {
          totalUsers,
          activeProjects: metrics.activeProjects,
          creditsIssued: metrics.totalCreditsMinted,
          revenue: metrics.totalDonationsProcessed,
          pendingVerifications: metrics.pendingProjects,
        },
        trends: dashboard.trends,
        recentActivity: dashboard.recentActivity,
      },
      { status: 200 }
    );
  } catch (error) {
    console.error('[api/admin/dashboard] Failed to load dashboard data:', error);
    return NextResponse.json({ error: 'Failed to load admin dashboard data' }, { status: 500 });
  }
}
