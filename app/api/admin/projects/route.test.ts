import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GET } from '@/app/api/admin/projects/route';

const mockIsAdminRequest = vi.fn();
const mockListAdminProjects = vi.fn();

vi.mock('@/lib/auth/admin', () => ({
  isAdminRequest: () => mockIsAdminRequest(),
}));

vi.mock('@/lib/admin/projects', () => ({
  listAdminProjects: (...args: unknown[]) => mockListAdminProjects(...args),
}));

describe('GET /api/admin/projects', () => {
  beforeEach(() => {
    mockIsAdminRequest.mockReset();
    mockListAdminProjects.mockReset();
  });

  it('returns 401 when caller is not an admin', async () => {
    mockIsAdminRequest.mockResolvedValueOnce(false);
    const response = await GET(new Request('http://localhost/api/admin/projects'));
    expect(response.status).toBe(401);
  });

  it('returns live projects list with filters for authorized admin', async () => {
    mockIsAdminRequest.mockResolvedValueOnce(true);
    mockListAdminProjects.mockResolvedValueOnce([
      { id: 'proj-1', name: 'Live Project', lifecycleStatus: 'Approved' },
    ]);

    const response = await GET(
      new Request('http://localhost/api/admin/projects?lifecycleStatus=Approved&search=Live')
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as { projects: Array<{ id: string }>; total: number };
    expect(body.total).toBe(1);
    expect(body.projects[0].id).toBe('proj-1');
    expect(mockListAdminProjects).toHaveBeenCalledWith({
      search: 'Live',
      lifecycleStatus: 'Approved',
      projectType: undefined,
      riskRating: undefined,
    });
  });

  it('returns 500 when database query fails', async () => {
    mockIsAdminRequest.mockResolvedValueOnce(true);
    mockListAdminProjects.mockRejectedValueOnce(new Error('DB connection lost'));

    const response = await GET(new Request('http://localhost/api/admin/projects'));
    expect(response.status).toBe(500);
  });
});
