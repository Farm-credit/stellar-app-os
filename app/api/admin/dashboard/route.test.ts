import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/auth/admin', () => ({ isAdminRequest: vi.fn() }));

const mockGetDashboard = vi.fn();
vi.mock('@/lib/api/admin/dashboard', () => ({
  getAdminDashboardData: (...args: unknown[]) => mockGetDashboard(...args),
}));

const mockQuery = vi.fn();
vi.mock('@/lib/db/client', () => ({
  getPool: () => ({ query: mockQuery }),
}));

import { isAdminRequest } from '@/lib/auth/admin';
import { GET } from './route';

const mockedAdmin = vi.mocked(isAdminRequest);

const DASHBOARD = {
  metrics: {
    totalProjects: 4,
    activeProjects: 2,
    pendingProjects: 1,
    archivedProjects: 1,
    totalDonationsProcessed: 1250,
    totalCreditsMinted: 320,
    totalCreditsRetired: 110,
  },
  trends: [{ label: 'Dec', donations: 1250, credits: 320 }],
  recentActivity: [
    {
      id: 'p1',
      type: 'project' as const,
      title: 'Project Approved',
      detail: 'Approved',
      timestamp: '2026-12-23T10:00:00.000Z',
    },
  ],
};

beforeEach(() => {
  vi.clearAllMocks();
  mockedAdmin.mockResolvedValue(true);
  mockGetDashboard.mockResolvedValue(DASHBOARD);
  mockQuery.mockResolvedValue({ rows: [{ total: 7 }] });
});

describe('GET /api/admin/dashboard', () => {
  it('requires an admin session', async () => {
    mockedAdmin.mockResolvedValueOnce(false);
    const response = await GET();
    expect(response.status).toBe(401);
    expect(mockGetDashboard).not.toHaveBeenCalled();
  });

  it('returns live PostgreSQL dashboard metrics and recent activity', async () => {
    const response = await GET();
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      metrics: typeof DASHBOARD.metrics;
      kpis: { totalUsers: number; activeProjects: number };
      trends: typeof DASHBOARD.trends;
      recentActivity: typeof DASHBOARD.recentActivity;
    };
    expect(body.metrics).toEqual(DASHBOARD.metrics);
    expect(body.kpis).toMatchObject({ totalUsers: 7, activeProjects: 2 });
    expect(body.trends).toEqual(DASHBOARD.trends);
    expect(body.recentActivity).toEqual(DASHBOARD.recentActivity);
  });

  it('returns 500 when dashboard queries fail', async () => {
    mockGetDashboard.mockRejectedValueOnce(new Error('database unavailable'));
    const response = await GET();
    expect(response.status).toBe(500);
  });
});
