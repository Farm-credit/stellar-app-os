import type { Pool } from 'pg';
import { getPool } from '@/lib/db/client';
import type {
  ActivityType,
  AdminDashboardData,
  DashboardActivity,
  DashboardTrendPoint,
} from '@/lib/types/adminDashboard';

export type QueryablePool = Pick<Pool, 'query'>;

type Row = Record<string, unknown>;

function toNumber(value: unknown): number {
  if (value === null || value === undefined) return 0;
  const num = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(num) ? num : 0;
}

function toIsoString(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'string') {
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? value : parsed.toISOString();
  }
  return new Date().toISOString();
}

async function queryRows(pool: QueryablePool, sql: string): Promise<Row[]> {
  const result = await pool.query(sql);
  return ((result as { rows?: Row[] } | undefined)?.rows ?? []) as Row[];
}

function countByLifecycle(rows: Row[]) {
  let total = 0;
  let active = 0;
  let pending = 0;
  let archived = 0;
  let creditsMinted = 0;

  for (const row of rows) {
    const status = String(row.lifecycle_status ?? row.status ?? '');
    const count = toNumber(row.count ?? row.total ?? 1);
    total += count;
    creditsMinted += toNumber(row.total_issued_tons ?? row.totalIssuedTons ?? row.credits ?? 0);

    if (status === 'Approved' || status === 'active') active += count;
    else if (status === 'Draft' || status === 'Under Review' || status === 'pending') pending += count;
    else if (status === 'Archived' || status === 'archived') archived += count;
  }

  return { total, active, pending, archived, creditsMinted };
}

function parseProjectMetrics(rows: Row[]) {
  const aggregate = rows[0];
  if (aggregate && aggregate.total_projects !== undefined) {
    return {
      totalProjects: toNumber(aggregate.total_projects),
      activeProjects: toNumber(aggregate.active_projects),
      pendingProjects: toNumber(aggregate.pending_projects),
      archivedProjects: toNumber(aggregate.archived_projects),
      creditsMinted: toNumber(aggregate.credits_minted),
    };
  }

  const grouped = countByLifecycle(rows);
  return {
    totalProjects: grouped.total,
    activeProjects: grouped.active,
    pendingProjects: grouped.pending,
    archivedProjects: grouped.archived,
    creditsMinted: grouped.creditsMinted,
  };
}

function parseTotal(rows: Row[], keys: string[]): number {
  const row = rows[0];
  if (!row) return 0;
  for (const key of keys) {
    if (row[key] !== undefined && row[key] !== null) return toNumber(row[key]);
  }
  return toNumber(row.total ?? row.count ?? row.amount ?? 0);
}

function fallbackTrendPoints(): DashboardTrendPoint[] {
  const points: DashboardTrendPoint[] = [];
  const now = new Date();
  for (let offset = 11; offset >= 0; offset -= 1) {
    const date = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - offset, 1));
    points.push({
      label: date.toLocaleString('en-US', { month: 'short', timeZone: 'UTC' }),
      donations: 0,
      credits: 0,
    });
  }
  return points;
}

function parseTrendRows(rows: Row[]): DashboardTrendPoint[] {
  if (rows.length === 0) return fallbackTrendPoints();

  return rows.map((row) => {
    let label = row.label;
    if (!label && row.month) {
      const parsed = new Date(String(row.month));
      label = Number.isNaN(parsed.getTime())
        ? String(row.month)
        : parsed.toLocaleString('en-US', { month: 'short', timeZone: 'UTC' });
    }
    return {
      label: typeof label === 'string' && label.length > 0 ? label : '—',
      donations: toNumber(row.donations ?? row.total_donations ?? row.amount ?? 0),
      credits: toNumber(row.credits ?? row.total_credits ?? row.minted ?? 0),
    };
  });
}

function makeActivity(
  type: ActivityType,
  row: Row,
  fallbackId: string,
  title: string,
  detail: string,
  timestamp: unknown,
  plantingDate?: unknown
): DashboardActivity {
  return {
    id: String(row.id ?? fallbackId),
    type,
    title: typeof row.title === 'string' && row.title.length > 0 ? row.title : title,
    detail: typeof row.detail === 'string' && row.detail.length > 0 ? row.detail : detail,
    timestamp: toIsoString(timestamp ?? row.timestamp ?? row.created_at ?? row.createdAt),
    ...(plantingDate ? { plantingDate: toIsoString(plantingDate) } : {}),
  };
}

export async function getAdminDashboardData(
  pool: QueryablePool = getPool()
): Promise<AdminDashboardData> {
  const [
    projectRows,
    donationRows,
    retirementRows,
    trendRows,
    recentProjectRows,
    recentDonationRows,
    recentMintRows,
    recentRetirementRows,
  ] = await Promise.all([
    queryRows(
      pool,
      `SELECT
         COUNT(*)::int AS total_projects,
         COUNT(*) FILTER (WHERE lifecycle_status = 'Approved')::int AS active_projects,
         COUNT(*) FILTER (WHERE lifecycle_status IN ('Draft', 'Under Review'))::int AS pending_projects,
         COUNT(*) FILTER (WHERE lifecycle_status = 'Archived')::int AS archived_projects,
         COALESCE(SUM(total_issued_tons), 0)::text AS credits_minted
       FROM admin_projects
       WHERE deleted_at IS NULL`
    ),
    queryRows(
      pool,
      `SELECT COALESCE(SUM(xlm_amount), 0)::text AS total_donations
       FROM sponsorship_events`
    ),
    queryRows(
      pool,
      `SELECT COALESCE(SUM(credit_amount), 0)::text AS total_retired
       FROM retirement_receipts`
    ),
    queryRows(
      pool,
      `WITH months AS (
         SELECT generate_series(
           (date_trunc('month', NOW()) - INTERVAL '11 months')::date,
           date_trunc('month', NOW())::date,
           INTERVAL '1 month'
         )::date AS month
       )
       SELECT
         TO_CHAR(m.month, 'Mon') AS label,
         m.month,
         COALESCE(d.total, 0)::text AS donations,
         COALESCE(c.total, 0)::text AS credits
       FROM months m
       LEFT JOIN (
         SELECT date_trunc('month', funded_at)::date AS month, SUM(xlm_amount) AS total
         FROM sponsorship_events
         WHERE funded_at >= date_trunc('month', NOW()) - INTERVAL '11 months'
         GROUP BY 1
       ) d ON d.month = m.month
       LEFT JOIN (
         SELECT date_trunc('month', created_at)::date AS month, SUM(total_issued_tons) AS total
         FROM admin_projects
         WHERE deleted_at IS NULL
           AND created_at >= date_trunc('month', NOW()) - INTERVAL '11 months'
         GROUP BY 1
       ) c ON c.month = m.month
       ORDER BY m.month ASC`
    ),
    queryRows(
      pool,
      `SELECT id, name, lifecycle_status, updated_at, created_at
       FROM admin_projects
       WHERE deleted_at IS NULL
       ORDER BY updated_at DESC
       LIMIT 5`
    ),
    queryRows(
      pool,
      `SELECT id, wallet, trees_funded, xlm_amount, funded_at
       FROM sponsorship_events
       ORDER BY funded_at DESC
       LIMIT 5`
    ),
    queryRows(
      pool,
      `SELECT id, project_id, measured_delta_kg, COALESCE(confirmed_at, created_at) AS created_at
       FROM field_credit_issuances
       ORDER BY COALESCE(confirmed_at, created_at) DESC
       LIMIT 5`
    ),
    queryRows(
      pool,
      `SELECT id, project_name, buyer_wallet, credit_amount, created_at
       FROM retirement_receipts
       ORDER BY created_at DESC
       LIMIT 5`
    ),
  ]);

  const projectMetrics = parseProjectMetrics(projectRows);
  const totalDonationsProcessed = parseTotal(donationRows, ['total_donations', 'donations', 'sum']);
  const totalCreditsRetired = parseTotal(retirementRows, [
    'total_retired',
    'totalRetired',
    'retired',
  ]);

  const projectActivity = recentProjectRows.map((row, index) => {
    const status = String(row.lifecycle_status ?? 'Under Review');
    const normalizedStatus =
      status === 'Draft' || status === 'Under Review' ? 'pending' : status.toLowerCase();
    return makeActivity(
      'project',
      row,
      `project-${index}`,
      `Project ${status}`,
      `${String(row.name ?? 'Project')} is ${normalizedStatus}`,
      row.updated_at ?? row.created_at
    );
  });

  const donationActivity = recentDonationRows.map((row, index) =>
    makeActivity(
      'donation',
      row,
      `donation-${index}`,
      'Donation received',
      `${toNumber(row.xlm_amount)} XLM donated by ${String(row.wallet ?? 'a sponsor')} (${
        toNumber(row.trees_funded) || 1
      } tree${toNumber(row.trees_funded) === 1 ? '' : 's'})`,
      row.funded_at,
      row.funded_at
    )
  );

  const mintActivity = recentMintRows.map((row, index) =>
    makeActivity(
      'mint',
      row,
      `mint-${index}`,
      'Credits minted',
      `${toNumber(row.measured_delta_kg)} kg verified for project ${String(
        row.project_id ?? 'unknown'
      )}`,
      row.created_at
    )
  );

  const retirementActivity = recentRetirementRows.map((row, index) =>
    makeActivity(
      'retire',
      row,
      `retire-${index}`,
      'Credits retired',
      `${toNumber(row.credit_amount)} credits retired by ${String(
        row.buyer_wallet ?? 'a buyer'
      )} from ${String(row.project_name ?? 'project')}`,
      row.created_at
    )
  );

  const recentActivity = [
    ...projectActivity,
    ...donationActivity,
    ...mintActivity,
    ...retirementActivity,
  ]
    .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
    .slice(0, 20);

  return {
    metrics: {
      totalProjects: projectMetrics.totalProjects,
      activeProjects: projectMetrics.activeProjects,
      pendingProjects: projectMetrics.pendingProjects,
      archivedProjects: projectMetrics.archivedProjects,
      totalDonationsProcessed,
      totalCreditsMinted: projectMetrics.creditsMinted,
      totalCreditsRetired,
    },
    trends: parseTrendRows(trendRows),
    recentActivity,
  };
}

export default getAdminDashboardData;
