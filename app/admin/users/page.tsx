'use client';

import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { AdminUserTable } from '@/components/organisms/AdminUserTable/AdminUserTable';

interface AdminUser {
  id: string;
  email?: string;
  name?: string;
  role?: string;
  status?: string;
  suspended?: boolean;
  [key: string]: unknown;
}

interface AdminUsersResponse {
  users?: AdminUser[];
  data?: AdminUser[];
  total?: number;
  page?: number;
  pageSize?: number;
  totalPages?: number;
}

const DEFAULT_PAGE_SIZE = 20;

export default function AdminUsersPage(): ReactNode {
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [page, setPage] = useState<number>(1);
  const [pageSize] = useState<number>(DEFAULT_PAGE_SIZE);
  const [search, setSearch] = useState<string>('');
  const [roleFilter, setRoleFilter] = useState<string>('');
  const [total, setTotal] = useState<number>(0);
  const [totalPages, setTotalPages] = useState<number>(1);
  const [actionError, setActionError] = useState<string | null>(null);

  const queryString = useMemo(() => {
    const params = new URLSearchParams();
    params.set('page', String(page));
    params.set('pageSize', String(pageSize));
    if (search.trim()) {
      params.set('search', search.trim());
    }
    if (roleFilter) {
      params.set('role', roleFilter);
    }
    return params.toString();
  }, [page, pageSize, search, roleFilter]);

  const fetchUsers = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch(`/api/admin/users?${queryString}`, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal,
      });
      if (!response.ok) {
        throw new Error(`Failed to load users (${response.status})`);
      }
      const payload = (await response.json()) as AdminUsersResponse | AdminUser[];
      const list = Array.isArray(payload)
        ? payload
        : payload.users ?? payload.data ?? [];
      setUsers(list);
      if (!Array.isArray(payload)) {
        const resolvedTotal = payload.total ?? list.length;
        setTotal(resolvedTotal);
        setTotalPages(
          payload.totalPages ??
            Math.max(1, Math.ceil(resolvedTotal / (payload.pageSize ?? pageSize))),
        );
      } else {
        setTotal(list.length);
        setTotalPages(1);
      }
    } catch (err) {
      if ((err as Error).name === 'AbortError') {
        return;
      }
      setError((err as Error).message || 'Failed to load users');
      setUsers([]);
    } finally {
      setLoading(false);
    }
  }, [queryString, pageSize]);

  useEffect(() => {
    const controller = new AbortController();
    void fetchUsers(controller.signal);
    return () => controller.abort();
  }, [fetchUsers]);

  const handleUserAction = useCallback(
    async (userId: string, action: string, reason?: string) => {
      setActionError(null);
      try {
        if (action === 'export') {
          const response = await fetch(`/api/admin/users/${userId}/export`, {
            method: 'POST',
          });
          if (!response.ok) {
            throw new Error(`Failed to export user (${response.status})`);
          }
          return;
        }

        if (action === 'delete') {
          const response = await fetch(`/api/admin/users/${userId}`, {
            method: 'DELETE',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ reason }),
          });
          if (!response.ok) {
            throw new Error(`Failed to delete user (${response.status})`);
          }
          await fetchUsers();
          return;
        }

        if (action === 'suspend' || action === 'unsuspend') {
          const response = await fetch('/api/admin/users', {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              userId,
              action,
              suspended: action === 'suspend',
              reason,
            }),
          });
          if (!response.ok) {
            throw new Error(`Failed to update user suspension (${response.status})`);
          }
          await fetchUsers();
          return;
        }

        if (action === 'role' || action.startsWith('role:')) {
          const role = action.startsWith('role:') ? action.slice('role:'.length) : reason;
          const response = await fetch('/api/admin/users', {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ userId, action: 'role', role }),
          });
          if (!response.ok) {
            throw new Error(`Failed to update user role (${response.status})`);
          }
          await fetchUsers();
          return;
        }

        // Fallback: treat unknown actions as a generic PATCH update.
        const response = await fetch('/api/admin/users', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ userId, action, reason }),
        });
        if (!response.ok) {
          throw new Error(`Failed to update user (${response.status})`);
        }
        await fetchUsers();
      } catch (err) {
        setActionError((err as Error).message || 'Action failed');
      }
    },
    [fetchUsers],
  );

  const handleSearchChange = (value: string) => {
    setPage(1);
    setSearch(value);
  };

  const handleRoleFilterChange = (value: string) => {
    setPage(1);
    setRoleFilter(value);
  };

  return (
    <div className="container mx-auto max-w-7xl px-4 py-8 sm:py-10">
      <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <h1 className="text-2xl font-semibold">Users</h1>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <input
            type="search"
            value={search}
            onChange={(e) => handleSearchChange(e.target.value)}
            placeholder="Search users..."
            aria-label="Search users"
            className="rounded border px-3 py-2 text-sm"
          />
          <select
            value={roleFilter}
            onChange={(e) => handleRoleFilterChange(e.target.value)}
            aria-label="Filter by role"
            className="rounded border px-3 py-2 text-sm"
          >
            <option value="">All roles</option>
            <option value="admin">Admin</option>
            <option value="user">User</option>
            <option value="moderator">Moderator</option>
          </select>
        </div>
      </div>

      {actionError && (
        <div role="alert" className="mb-4 rounded border border-red-300 bg-red-50 px-4 py-2 text-sm text-red-700">
          {actionError}
        </div>
      )}

      {loading ? (
        <div role="status" className="py-8 text-center text-sm text-gray-500">
          Loading users...
        </div>
      ) : error ? (
        <div role="alert" className="rounded border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-700">
          <p>{error}</p>
          <button
            type="button"
            onClick={() => void fetchUsers()}
            className="mt-2 rounded border px-3 py-1 text-sm"
          >
            Retry
          </button>
        </div>
      ) : (
        <>
          <AdminUserTable users={users} onUserAction={handleUserAction} />
          <div className="mt-4 flex items-center justify-between text-sm">
            <span>
              Showing page {page} of {totalPages} ({total} total)
            </span>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="rounded border px-3 py-1 disabled:opacity-50"
              >
                Previous
              </button>
              <button
                type="button"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="rounded border px-3 py-1 disabled:opacity-50"
              >
                Next
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}