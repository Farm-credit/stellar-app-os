import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/auth/admin', () => ({ isAdminRequest: vi.fn() }));
vi.mock('@/lib/audit', () => ({ auditLog: vi.fn() }));

const mockListUsers = vi.fn();
const mockGetAdminUser = vi.fn();
const mockUpdateUserRole = vi.fn();
const mockSuspendUser = vi.fn();
const mockUnsuspendUser = vi.fn();
const mockDeleteUserData = vi.fn();

vi.mock('@/lib/db/user', () => ({
  listUsers: (...args: unknown[]) => mockListUsers(...args),
  getAdminUser: (...args: unknown[]) => mockGetAdminUser(...args),
  updateUserRole: (...args: unknown[]) => mockUpdateUserRole(...args),
  suspendUser: (...args: unknown[]) => mockSuspendUser(...args),
  unsuspendUser: (...args: unknown[]) => mockUnsuspendUser(...args),
  deleteUserData: (...args: unknown[]) => mockDeleteUserData(...args),
}));

import { auditLog } from '@/lib/audit';
import { isAdminRequest } from '@/lib/auth/admin';
import { GET, PATCH } from './route';
import { DELETE } from './[id]/route';
import { POST as EXPORT } from './[id]/export/route';

const mockedAdmin = vi.mocked(isAdminRequest);
const mockedAudit = vi.mocked(auditLog);

const NOW = new Date('2026-12-23T10:00:00.000Z');
const BASE_USER = {
  id: '11111111-1111-4111-8111-111111111111',
  email: 'farmer@example.com',
  name: 'Farmer',
  walletAddress: 'GWALLET',
  role: 'user' as const,
  suspended: false,
  suspensionReason: null,
  suspendedAt: null,
  lastActiveAt: NOW,
  createdAt: NOW,
  updatedAt: NOW,
};

beforeEach(() => {
  vi.clearAllMocks();
  mockedAdmin.mockResolvedValue(true);
});

describe('GET /api/admin/users', () => {
  it('requires an admin session', async () => {
    mockedAdmin.mockResolvedValueOnce(false);
    const response = await GET(new Request('http://localhost/api/admin/users'));
    expect(response.status).toBe(401);
    expect(mockListUsers).not.toHaveBeenCalled();
  });

  it('passes server-backed pagination, search, and role filters to PostgreSQL', async () => {
    mockListUsers.mockResolvedValueOnce({
      users: [BASE_USER],
      total: 1,
      page: 2,
      limit: 10,
      totalPages: 1,
    });

    const response = await GET(
      new Request(
        'http://localhost/api/admin/users?page=2&pageSize=10&search=farmer&role=ADMIN'
      )
    );

    expect(response.status).toBe(200);
    expect(mockListUsers).toHaveBeenCalledWith({
      page: 2,
      limit: 10,
      search: 'farmer',
      role: 'admin',
    });

    const body = (await response.json()) as {
      users: Array<{ id: string; status: string; role: string }>;
      total: number;
      pageSize: number;
      totalPages: number;
      pagination: { page: number; limit: number; total: number };
    };
    expect(body.users[0]).toMatchObject({ id: BASE_USER.id, status: 'Active', role: 'user' });
    expect(body.total).toBe(1);
    expect(body.pageSize).toBe(10);
    expect(body.totalPages).toBe(1);
    expect(body.pagination).toMatchObject({ page: 2, limit: 10, total: 1 });
  });

  it('returns 400 for invalid query parameters and 500 on database failure', async () => {
    const bad = await GET(new Request('http://localhost/api/admin/users?page=0'));
    expect(bad.status).toBe(400);

    mockListUsers.mockRejectedValueOnce(new Error('db down'));
    const failed = await GET(new Request('http://localhost/api/admin/users'));
    expect(failed.status).toBe(500);
  });
});

describe('PATCH /api/admin/users', () => {
  it('updates a role with audit logging', async () => {
    mockUpdateUserRole.mockResolvedValueOnce({ ...BASE_USER, role: 'admin' });

    const response = await PATCH(
      new Request('http://localhost/api/admin/users', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'x-admin-user': 'admin-1' },
        body: JSON.stringify({ userId: BASE_USER.id, action: 'role', role: 'ADMIN' }),
      })
    );

    expect(response.status).toBe(200);
    expect(mockUpdateUserRole).toHaveBeenCalledWith(BASE_USER.id, 'admin');
    expect(mockedAudit).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'USER_ROLE_UPDATED', actorId: 'admin-1' })
    );
    const body = (await response.json()) as { user: { role: string } };
    expect(body.user.role).toBe('admin');
  });

  it('suspends and unsuspends users with audit logging', async () => {
    mockSuspendUser.mockResolvedValueOnce({ ...BASE_USER, suspended: true });
    const suspended = await PATCH(
      new Request('http://localhost/api/admin/users', {
        method: 'PATCH',
        body: JSON.stringify({
          userId: BASE_USER.id,
          action: 'suspend',
          suspended: true,
          reason: 'fraud review',
        }),
      })
    );
    expect(suspended.status).toBe(200);
    expect(mockSuspendUser).toHaveBeenCalledWith(BASE_USER.id, 'fraud review');
    expect(mockedAudit).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'USER_SUSPENDED' })
    );

    mockUnsuspendUser.mockResolvedValueOnce({ ...BASE_USER, suspended: false });
    const unsuspended = await PATCH(
      new Request('http://localhost/api/admin/users', {
        method: 'PATCH',
        body: JSON.stringify({ userId: BASE_USER.id, action: 'unsuspend' }),
      })
    );
    expect(unsuspended.status).toBe(200);
    expect(mockUnsuspendUser).toHaveBeenCalledWith(BASE_USER.id);
  });

  it('returns 404 when the target user does not exist and 400 for invalid bodies', async () => {
    mockUpdateUserRole.mockResolvedValueOnce(null);
    const missing = await PATCH(
      new Request('http://localhost/api/admin/users', {
        method: 'PATCH',
        body: JSON.stringify({ userId: 'missing', role: 'admin' }),
      })
    );
    expect(missing.status).toBe(404);

    const invalid = await PATCH(
      new Request('http://localhost/api/admin/users', {
        method: 'PATCH',
        body: JSON.stringify({ userId: BASE_USER.id }),
      })
    );
    expect(invalid.status).toBe(400);
  });
});

describe('DELETE and export /api/admin/users/[id]', () => {
  it('deletes a user through PostgreSQL and records an audit event', async () => {
    mockGetAdminUser.mockResolvedValueOnce(BASE_USER);
    mockDeleteUserData.mockResolvedValueOnce(undefined);

    const response = await DELETE(
      new Request(`http://localhost/api/admin/users/${BASE_USER.id}`, {
        method: 'DELETE',
        body: JSON.stringify({ reason: 'GDPR request' }),
      }),
      { params: Promise.resolve({ id: BASE_USER.id }) }
    );

    expect(response.status).toBe(200);
    expect(mockDeleteUserData).toHaveBeenCalledWith(BASE_USER.id);
    expect(mockedAudit).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'USER_DELETED' })
    );
  });

  it('returns 404 when deleting or exporting an unknown user', async () => {
    mockGetAdminUser.mockResolvedValueOnce(null);
    const deleteResponse = await DELETE(
      new Request('http://localhost/api/admin/users/missing', { method: 'DELETE' }),
      { params: Promise.resolve({ id: 'missing' }) }
    );
    expect(deleteResponse.status).toBe(404);

    mockGetAdminUser.mockResolvedValueOnce(null);
    const exportResponse = await EXPORT(
      new Request('http://localhost/api/admin/users/missing/export', { method: 'POST' }),
      { params: Promise.resolve({ id: 'missing' }) }
    );
    expect(exportResponse.status).toBe(404);
  });

  it('exports the user as a downloadable JSON attachment', async () => {
    mockGetAdminUser.mockResolvedValueOnce(BASE_USER);
    const response = await EXPORT(
      new Request(`http://localhost/api/admin/users/${BASE_USER.id}/export`, { method: 'POST' }),
      { params: Promise.resolve({ id: BASE_USER.id }) }
    );
    expect(response.status).toBe(200);
    expect(response.headers.get('content-disposition')).toContain('.json');
    const body = (await response.json()) as { user: { email: string } };
    expect(body.user.email).toBe(BASE_USER.email);
  });
});
