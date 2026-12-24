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
const clientQuery = vi.fn();
const release = vi.fn();
const connect = vi.fn();

describe('admin verification queue API', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    requireAdminApi.mockResolvedValue(null);
    connect.mockResolvedValue({ query: clientQuery, release });
    getPool.mockReturnValue({ query, connect });
  });

  it('rejects unauthenticated queue reads', async () => {
    requireAdminApi.mockResolvedValue(
      NextResponse.json({ error: 'Unauthorized' }, { status: 401 }),
    );

    const response = await GET();

    expect(response.status).toBe(401);
    expect(getPool).not.toHaveBeenCalled();
  });

  it('maps live waitlist entries and submitted photos into queue projects', async () => {
    query.mockResolvedValue({
      rows: [{
        id: 'wait-1',
        tree_id: 'TREE-1',
        species: 'mango',
        region: 'Lagos',
        sponsor_name: 'Amina',
        created_at: new Date('2026-12-20T10:00:00.000Z'),
        decision: null,
        documents: [{
          id: 'photo-1',
          url: 'https://images.example/tree.jpg',
          uploadedAt: '2026-12-20T10:01:00.000Z',
        }],
      }],
    });

    const response = await GET();
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.projects[0]).toMatchObject({
      id: 'wait-1',
      projectName: 'mango planting project',
      applicantName: 'Amina',
      location: 'Lagos',
      queueStatus: 'pending',
    });
    expect(body.projects[0].documents[0].url).toBe('https://images.example/tree.jpg');
    expect(query.mock.calls[0][0]).toContain('FROM planting_waitlist');
    expect(query.mock.calls[0][0]).toContain('FROM verifier_audits');
  });

  it('validates decisions before opening a database transaction', async () => {
    const response = await POST(new Request('http://localhost/api/admin/verification', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ projectId: 'wait-1', decision: 'approved', reason: 'short' }),
    }));

    expect(response.status).toBe(422);
    expect(connect).not.toHaveBeenCalled();
  });

  it('persists a decision and immutable audit entry in one transaction', async () => {
    clientQuery
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({ rows: [{ id: 'wait-1', tree_id: 'TREE-1', created_at: new Date('2026-12-20T10:00:00.000Z') }] })
      .mockResolvedValueOnce({ rows: [], rowCount: 0 }) // no prior decision
      .mockResolvedValueOnce({ rows: [] }) // verifier_audits
      .mockResolvedValueOnce({ rows: [] }) // admin_override_audit
      .mockResolvedValueOnce({ rows: [] }); // COMMIT

    const response = await POST(new Request('http://localhost/api/admin/verification', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        projectId: 'wait-1',
        decision: 'approved',
        reason: 'All submitted planting evidence has been reviewed.',
      }),
    }));

    expect(response.status).toBe(200);
    expect(clientQuery).toHaveBeenCalledWith('BEGIN');
    expect(clientQuery.mock.calls.some(([sql]) => /INSERT INTO verifier_audits/i.test(sql))).toBe(true);
    expect(clientQuery.mock.calls.some(([sql]) => /INSERT INTO admin_override_audit/i.test(sql))).toBe(true);
    expect(clientQuery).toHaveBeenLastCalledWith('COMMIT');
    expect(release).toHaveBeenCalledOnce();
  });
});
