import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextResponse } from 'next/server';

const { getPool, requireAdminApi } = vi.hoisted(() => ({
  getPool: vi.fn(),
  requireAdminApi: vi.fn(),
}));

vi.mock('@/lib/db/client', () => ({ getPool }));
vi.mock('@/lib/auth/admin', () => ({ requireAdminApi }));

import { GET, POST } from './route';

const query = vi.fn();

describe('admin verification comments API', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    requireAdminApi.mockResolvedValue(null);
    getPool.mockReturnValue({ query });
  });

  it('rejects unauthenticated comment reads', async () => {
    requireAdminApi.mockResolvedValue(NextResponse.json({ error: 'Unauthorized' }, { status: 401 }));

    const response = await GET();

    expect(response.status).toBe(401);
    expect(getPool).not.toHaveBeenCalled();
  });

  it('returns persisted threaded comments', async () => {
    query.mockResolvedValue({
      rows: [{
        id: 'comment-1',
        project_id: 'wait-1',
        parent_id: null,
        author_display: 'Admin Reviewer',
        content: 'Reviewed the planting evidence.',
        created_at: new Date('2026-12-24T08:00:00.000Z'),
      }],
    });

    const response = await GET();
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.comments[0]).toMatchObject({
      id: 'comment-1',
      projectId: 'wait-1',
      parentId: null,
      author: 'Admin Reviewer',
      content: 'Reviewed the planting evidence.',
    });
  });

  it('persists a comment after validating its waitlist project', async () => {
    query
      .mockResolvedValueOnce({ rows: [{ '?column?': 1 }], rowCount: 1 })
      .mockResolvedValueOnce({
        rows: [{
          id: 'comment-2',
          project_id: 'wait-1',
          parent_id: null,
          author_display: 'Admin Reviewer',
          content: 'Please confirm the submitted location.',
          created_at: new Date('2026-12-24T08:00:00.000Z'),
        }],
      });

    const response = await POST(new Request('http://localhost/api/admin/verification/comments', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        projectId: 'wait-1',
        parentId: null,
        content: 'Please confirm the submitted location.',
      }),
    }));
    const body = await response.json();

    expect(response.status).toBe(201);
    expect(body.comment.projectId).toBe('wait-1');
    expect(query).toHaveBeenCalledTimes(2);
    expect(query.mock.calls[1][0]).toContain('INSERT INTO admin_verification_comments');
  });

  it('rejects replies to comments from another project', async () => {
    query
      .mockResolvedValueOnce({ rows: [{ '?column?': 1 }], rowCount: 1 })
      .mockResolvedValueOnce({ rows: [], rowCount: 0 });

    const response = await POST(new Request('http://localhost/api/admin/verification/comments', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        projectId: 'wait-1',
        parentId: 'comment-other',
        content: 'This reply must not cross projects.',
      }),
    }));

    expect(response.status).toBe(404);
    expect(query).toHaveBeenCalledTimes(2);
  });
});
