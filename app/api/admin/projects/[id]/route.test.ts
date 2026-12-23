import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GET, PATCH } from '@/app/api/admin/projects/[id]/route';

const mockIsAdminRequest = vi.fn();
const mockGetAdminProjectById = vi.fn();
const mockUpdateAdminProject = vi.fn();

vi.mock('@/lib/auth/admin', () => ({
  isAdminRequest: () => mockIsAdminRequest(),
}));

vi.mock('@/lib/admin/projects', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/admin/projects')>();
  return {
    ...actual,
    getAdminProjectById: (...args: unknown[]) => mockGetAdminProjectById(...args),
    updateAdminProject: (...args: unknown[]) => mockUpdateAdminProject(...args),
  };
});

const routeContext = { params: Promise.resolve({ id: 'proj-1' }) };

describe('/api/admin/projects/[id]', () => {
  beforeEach(() => {
    mockIsAdminRequest.mockReset();
    mockGetAdminProjectById.mockReset();
    mockUpdateAdminProject.mockReset();
  });

  it('GET returns 401 when unauthorized', async () => {
    mockIsAdminRequest.mockResolvedValueOnce(false);
    const res = await GET(new Request('http://localhost/api/admin/projects/proj-1'), routeContext);
    expect(res.status).toBe(401);
  });

  it('GET returns 404 when project is not found', async () => {
    mockIsAdminRequest.mockResolvedValueOnce(true);
    mockGetAdminProjectById.mockResolvedValueOnce(null);
    const res = await GET(new Request('http://localhost/api/admin/projects/proj-1'), routeContext);
    expect(res.status).toBe(404);
  });

  it('GET returns 200 with live project record', async () => {
    mockIsAdminRequest.mockResolvedValueOnce(true);
    mockGetAdminProjectById.mockResolvedValueOnce({ id: 'proj-1', name: 'Live Project' });
    const res = await GET(new Request('http://localhost/api/admin/projects/proj-1'), routeContext);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { project: { id: string } };
    expect(body.project.id).toBe('proj-1');
  });

  it('PATCH returns 400 on invalid JSON', async () => {
    mockIsAdminRequest.mockResolvedValueOnce(true);
    const res = await PATCH(
      new Request('http://localhost/api/admin/projects/proj-1', {
        method: 'PATCH',
        body: '{invalid-json',
      }),
      routeContext
    );
    expect(res.status).toBe(400);
  });

  it('PATCH returns 400 when request_revision omits revisionNotes', async () => {
    mockIsAdminRequest.mockResolvedValueOnce(true);
    const res = await PATCH(
      new Request('http://localhost/api/admin/projects/proj-1', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'request_revision' }),
      }),
      routeContext
    );
    expect(res.status).toBe(400);
  });

  it('PATCH persists project approval', async () => {
    mockIsAdminRequest.mockResolvedValueOnce(true);
    mockUpdateAdminProject.mockResolvedValueOnce({
      id: 'proj-1',
      lifecycleStatus: 'Approved',
      verificationEnabled: true,
    });

    const res = await PATCH(
      new Request('http://localhost/api/admin/projects/proj-1', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'approve', actor: 'Admin User' }),
      }),
      routeContext
    );

    expect(res.status).toBe(200);
    const body = (await res.json()) as { project: { lifecycleStatus: string } };
    expect(body.project.lifecycleStatus).toBe('Approved');
  });

  it('PATCH persists reward pool allocation', async () => {
    mockIsAdminRequest.mockResolvedValueOnce(true);
    mockUpdateAdminProject.mockResolvedValueOnce({
      id: 'proj-1',
      rewardPoolAllocationUsd: 50000,
      rewardPoolAsset: 'USDC',
    });

    const res = await PATCH(
      new Request('http://localhost/api/admin/projects/proj-1', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'allocate_reward_pool',
          rewardPoolAllocationUsd: 50000,
          rewardPoolAsset: 'USDC',
        }),
      }),
      routeContext
    );

    expect(res.status).toBe(200);
    const body = (await res.json()) as { project: { rewardPoolAllocationUsd: number } };
    expect(body.project.rewardPoolAllocationUsd).toBe(50000);
  });
});
