import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import AdminUsersPage from './page';

const API_USER = {
  id: '11111111-1111-4111-8111-111111111111',
  email: 'farmer@example.com',
  name: 'Farmer',
  walletAddress: 'GWALLET1234567890',
  role: 'user',
  status: 'Active',
  suspended: false,
  totalDonations: 1200,
  totalCredits: 42,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-02T00:00:00.000Z',
  lastActiveAt: '2026-01-02T00:00:00.000Z',
  activityLog: [],
  auditLog: [],
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe('AdminUsersPage', () => {
  it('loads paginated users from /api/admin/users and renders live rows', async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        users: [API_USER],
        total: 1,
        page: 1,
        pageSize: 20,
        totalPages: 1,
      }),
    })) as unknown as typeof fetch;
    vi.stubGlobal('fetch', fetchMock);

    render(<AdminUsersPage />);

    await waitFor(() => expect(screen.getAllByText(/1 total/).length).toBeGreaterThan(0));
    const firstCall = String((fetchMock as unknown as ReturnType<typeof vi.fn>).mock.calls[0]?.[0]);
    expect(firstCall).toBe('/api/admin/users?page=1&pageSize=20');
    expect(screen.getByLabelText(`Role for user ${API_USER.id}`)).toHaveValue('user');
  });
});
