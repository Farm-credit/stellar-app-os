import { describe, expect, it, vi } from 'vitest';
import { getAdminDashboardData } from './dashboard';

function fakePool(rowsByTable: Record<string, Record<string, unknown>[]>) {
  const query = vi.fn(async (sql: string) => {
    if (sql.includes('GROUP BY 1') && sql.includes('generate_series')) {
      return { rows: rowsByTable.trends ?? [] };
    }
    if (sql.includes('COUNT(*) FILTER')) return { rows: rowsByTable.projects ?? [] };
    if (sql.includes('ORDER BY funded_at')) return { rows: rowsByTable.recentDonations ?? [] };
    if (sql.includes('SUM(xlm_amount)') && sql.includes('sponsorship_events')) {
      return { rows: rowsByTable.donations ?? [] };
    }
    if (sql.includes('SUM(credit_amount)')) return { rows: rowsByTable.retired ?? [] };
    if (sql.includes('FROM admin_projects') && sql.includes('ORDER BY updated_at')) {
      return { rows: rowsByTable.recentProjects ?? [] };
    }
    if (sql.includes('FROM field_credit_issuances')) {
      return { rows: rowsByTable.recentMints ?? [] };
    }
    if (sql.includes('FROM retirement_receipts') && sql.includes('ORDER BY created_at')) {
      return { rows: rowsByTable.recentRetirements ?? [] };
    }
    return { rows: [] };
  });
  return { pool: { query }, query };
}

describe('getAdminDashboardData', () => {
  it('maps live PostgreSQL aggregates, trends, and activity into dashboard data', async () => {
    const { pool, query } = fakePool({
      projects: [
        {
          total_projects: 5,
          active_projects: 3,
          pending_projects: 1,
          archived_projects: 1,
          credits_minted: '420.5',
        },
      ],
      donations: [{ total_donations: '1500.25' }],
      retired: [{ total_retired: '210' }],
      trends: [
        { label: 'Nov', donations: '700', credits: '200' },
        { label: 'Dec', donations: '800.25', credits: '220.5' },
      ],
      recentProjects: [
        {
          id: 'p1',
          name: 'Mangrove Kenya',
          lifecycle_status: 'Under Review',
          updated_at: '2026-12-22T10:00:00.000Z',
        },
      ],
      recentDonations: [
        {
          id: 'd1',
          wallet: 'GWALLET',
          trees_funded: 3,
          xlm_amount: '120',
          funded_at: '2026-12-23T09:00:00.000Z',
        },
      ],
      recentMints: [
        {
          id: 'm1',
          project_id: 'PLOT-1',
          measured_delta_kg: '50',
          created_at: '2026-12-21T09:00:00.000Z',
        },
      ],
      recentRetirements: [
        {
          id: 'r1',
          project_name: 'Mangrove Kenya',
          buyer_wallet: 'GBUYER',
          credit_amount: '25',
          created_at: '2026-12-20T09:00:00.000Z',
        },
      ],
    });

    const data = await getAdminDashboardData(pool);

    expect(query).toHaveBeenCalled();
    expect(data.metrics).toEqual({
      totalProjects: 5,
      activeProjects: 3,
      pendingProjects: 1,
      archivedProjects: 1,
      totalDonationsProcessed: 1500.25,
      totalCreditsMinted: 420.5,
      totalCreditsRetired: 210,
    });
    expect(data.trends).toEqual([
      { label: 'Nov', donations: 700, credits: 200 },
      { label: 'Dec', donations: 800.25, credits: 220.5 },
    ]);
    expect(data.recentActivity).toHaveLength(4);
    expect(data.recentActivity[0]).toMatchObject({
      id: 'd1',
      type: 'donation',
    });
    expect(data.recentActivity.map((item) => item.type)).toEqual(
      expect.arrayContaining(['project', 'donation', 'mint', 'retire'])
    );
  });

  it('returns zeroed metrics and a 12-month empty trend when no rows exist', async () => {
    const { pool } = fakePool({});
    const data = await getAdminDashboardData(pool);
    expect(data.metrics).toEqual({
      totalProjects: 0,
      activeProjects: 0,
      pendingProjects: 0,
      archivedProjects: 0,
      totalDonationsProcessed: 0,
      totalCreditsMinted: 0,
      totalCreditsRetired: 0,
    });
    expect(data.trends).toHaveLength(12);
    expect(data.recentActivity).toEqual([]);
  });
});
