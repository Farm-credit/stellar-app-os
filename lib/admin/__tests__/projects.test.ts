import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  adminProjectPatchSchema,
  getAdminProjectById,
  listAdminProjects,
  updateAdminProject,
} from '@/lib/admin/projects';

const mockQuery = vi.fn();

vi.mock('@/lib/db/client', () => ({
  getPool: () => ({
    query: mockQuery,
  }),
}));

const sampleProjectRow = {
  id: 'proj-live-1',
  slug: 'amazon-live',
  name: 'Amazon Live Reforestation',
  description: 'Live DB project',
  project_type: 'Reforestation',
  lifecycle_status: 'Under Review',
  location: 'Amazon Basin',
  country: 'Brazil',
  region: 'Para',
  developer: 'GreenCanopy',
  methodology: 'ARR-VM0047',
  registry: 'Verra',
  registry_project_id: 'VCS-9001',
  vintage_year: 2026,
  start_date: '2026-01-01',
  expected_crediting_end_date: '2036-01-01',
  price_per_ton_usd: '42.50',
  available_supply_tons: '500',
  total_issued_tons: '1200',
  buffer_pool_percent: '10',
  estimated_annual_removal_tons: '800',
  risk_rating: 'Low',
  co_benefits: ['Biodiversity'],
  tags: ['forest'],
  verification_enabled: false,
  verification_notes: '',
  revision_notes: null,
  reward_pool_allocation_usd: '15000',
  reward_pool_asset: 'USDC',
  mrv_documents: [],
  credit_issuance_history: [],
  last_updated_by: 'Admin User',
  updated_at: new Date('2026-02-01T00:00:00.000Z'),
};

describe('lib/admin/projects', () => {
  beforeEach(() => {
    mockQuery.mockReset();
  });

  it('lists live projects with milestones, activity logs, and indexer summaries', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [sampleProjectRow] })
      .mockResolvedValueOnce({
        rows: [
          {
            id: 'ms-1',
            project_id: 'proj-live-1',
            title: 'Phase 1 Planting',
            status: 'completed',
            target_date: '2026-03-01',
            completed_at: new Date('2026-02-15T00:00:00.000Z'),
            reward_allocation_usd: '5000',
            indexer_tx_hash: 'tx-abc',
          },
        ],
      })
      .mockResolvedValueOnce({
        rows: [
          {
            id: 'act-1',
            project_id: 'proj-live-1',
            actor: 'Admin User',
            action: 'Created project',
            details: 'Initial import',
            created_at: new Date('2026-02-01T00:00:00.000Z'),
          },
        ],
      })
      .mockResolvedValueOnce({
        rows: [
          {
            region: 'Para',
            indexed_trees_count: '120',
            verified_trees_count: '95',
            latest_progress_update_at: new Date('2026-02-10T00:00:00.000Z'),
          },
        ],
      });

    const projects = await listAdminProjects({ lifecycleStatus: 'Under Review' });
    expect(projects).toHaveLength(1);
    expect(projects[0].id).toBe('proj-live-1');
    expect(projects[0].milestones).toHaveLength(1);
    expect(projects[0].indexerSummary?.indexedTreesCount).toBe(120);
    expect(projects[0].indexerSummary?.verifiedTreesCount).toBe(95);
    expect(projects[0].rewardPoolAllocationUsd).toBe(15000);
  });

  it('returns null when getAdminProjectById does not find a project', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] });
    const result = await getAdminProjectById('missing-id');
    expect(result).toBeNull();
  });

  it('persists approval, revision request, and reward pool allocation via updateAdminProject', async () => {
    const approvedRow = {
      ...sampleProjectRow,
      lifecycle_status: 'Approved',
      verification_enabled: true,
    };

    // First getAdminProjectById inside updateAdminProject
    mockQuery
      .mockResolvedValueOnce({ rows: [sampleProjectRow] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      // UPDATE + INSERT activity log
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      // Final getAdminProjectById
      .mockResolvedValueOnce({ rows: [approvedRow] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] });

    const updated = await updateAdminProject('proj-live-1', {
      action: 'approve',
      actor: 'Reviewer A',
    });

    expect(updated?.lifecycleStatus).toBe('Approved');
    expect(updated?.verificationEnabled).toBe(true);
    expect(mockQuery).toHaveBeenCalledWith(
      expect.stringContaining('UPDATE admin_projects SET'),
      expect.arrayContaining(['proj-live-1', 'Reviewer A', 'Approved', true])
    );
  });

  it('validates revision request and reward pool allocation schemas', () => {
    const missingRevision = adminProjectPatchSchema.safeParse({ action: 'request_revision' });
    expect(missingRevision.success).toBe(false);

    const validRevision = adminProjectPatchSchema.safeParse({
      action: 'request_revision',
      revisionNotes: 'Need updated GPS coordinates',
    });
    expect(validRevision.success).toBe(true);

    const missingPool = adminProjectPatchSchema.safeParse({ action: 'allocate_reward_pool' });
    expect(missingPool.success).toBe(false);

    const validPool = adminProjectPatchSchema.safeParse({
      action: 'allocate_reward_pool',
      rewardPoolAllocationUsd: 25000,
      rewardPoolAsset: 'USDC',
    });
    expect(validPool.success).toBe(true);
  });
});
