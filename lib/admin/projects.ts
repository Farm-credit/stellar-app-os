import { z } from 'zod';
import { getPool } from '@/lib/db/client';
import type {
  AdminActivityLogEntry,
  AdminCreditIssuanceRecord,
  AdminMrvDocument,
  AdminProjectDetail,
  AdminProjectIndexerSummary,
  AdminProjectLifecycleStatus,
  AdminProjectMilestone,
  AdminProjectType,
  AdminRiskRating,
} from '@/lib/types/adminProject';

export const ADMIN_PROJECT_TYPES = [
  'Reforestation',
  'Renewable Energy',
  'Mangrove Restoration',
  'Sustainable Agriculture',
  'Blue Carbon',
  'Direct Air Capture',
  'Other',
] as const;

export const ADMIN_LIFECYCLE_STATUSES = [
  'Draft',
  'Under Review',
  'Approved',
  'Paused',
  'Archived',
] as const;

export const ADMIN_RISK_RATINGS = ['Low', 'Medium', 'High'] as const;

export const adminProjectPatchSchema = z
  .object({
    action: z
      .enum([
        'approve',
        'request_revision',
        'pause',
        'archive',
        'delete',
        'allocate_reward_pool',
        'update',
      ])
      .optional(),
    actor: z.string().trim().min(1).max(120).optional(),
    reason: z.string().trim().max(2000).optional(),
    revisionNotes: z.string().trim().max(2000).optional(),
    rewardPoolAllocationUsd: z.number().min(0).max(100_000_000).optional(),
    rewardPoolAsset: z.string().trim().min(2).max(16).optional(),
    name: z.string().trim().min(1).max(200).optional(),
    slug: z.string().trim().min(1).max(200).optional(),
    description: z.string().max(5000).optional(),
    type: z.enum(ADMIN_PROJECT_TYPES).optional(),
    lifecycleStatus: z.enum(ADMIN_LIFECYCLE_STATUSES).optional(),
    location: z.string().max(200).optional(),
    country: z.string().max(120).optional(),
    region: z.string().max(120).optional(),
    developer: z.string().max(200).optional(),
    methodology: z.string().max(120).optional(),
    registry: z.string().max(120).optional(),
    registryProjectId: z.string().max(120).optional(),
    vintageYear: z.number().int().min(1990).max(2100).optional(),
    startDate: z.string().max(40).optional(),
    expectedCreditingEndDate: z.string().max(40).optional(),
    pricePerTonUsd: z.number().min(0).optional(),
    availableSupplyTons: z.number().min(0).optional(),
    totalIssuedTons: z.number().min(0).optional(),
    bufferPoolPercent: z.number().min(0).max(100).optional(),
    estimatedAnnualRemovalTons: z.number().min(0).optional(),
    riskRating: z.enum(ADMIN_RISK_RATINGS).optional(),
    coBenefits: z.array(z.string().trim().min(1)).optional(),
    tags: z.array(z.string().trim().min(1)).optional(),
    verificationEnabled: z.boolean().optional(),
    verificationNotes: z.string().max(4000).optional(),
  })
  .refine(
    (data) => {
      if (data.action === 'request_revision') {
        const note = data.revisionNotes ?? data.reason ?? '';
        return note.trim().length > 0;
      }
      return true;
    },
    {
      message: 'revisionNotes or reason is required when requesting a revision',
      path: ['revisionNotes'],
    }
  )
  .refine(
    (data) => {
      if (data.action === 'allocate_reward_pool') {
        return typeof data.rewardPoolAllocationUsd === 'number';
      }
      return true;
    },
    {
      message: 'rewardPoolAllocationUsd is required when allocating a reward pool',
      path: ['rewardPoolAllocationUsd'],
    }
  );

export type AdminProjectPatchInput = z.infer<typeof adminProjectPatchSchema>;

interface AdminProjectRow {
  id: string;
  slug: string;
  name: string;
  description: string;
  project_type: AdminProjectType;
  lifecycle_status: AdminProjectLifecycleStatus;
  location: string;
  country: string;
  region: string;
  developer: string;
  methodology: string;
  registry: string;
  registry_project_id: string;
  vintage_year: number;
  start_date: string;
  expected_crediting_end_date: string;
  price_per_ton_usd: string | number;
  available_supply_tons: string | number;
  total_issued_tons: string | number;
  buffer_pool_percent: string | number;
  estimated_annual_removal_tons: string | number;
  risk_rating: AdminRiskRating;
  co_benefits: string[] | null;
  tags: string[] | null;
  verification_enabled: boolean;
  verification_notes: string;
  revision_notes: string | null;
  reward_pool_allocation_usd: string | number | null;
  reward_pool_asset: string | null;
  mrv_documents: AdminMrvDocument[] | null;
  credit_issuance_history: AdminCreditIssuanceRecord[] | null;
  last_updated_by: string;
  updated_at: Date | string;
}

interface MilestoneRow {
  id: string;
  project_id: string;
  title: string;
  status: AdminProjectMilestone['status'];
  target_date: string | null;
  completed_at: Date | string | null;
  reward_allocation_usd: string | number;
  indexer_tx_hash: string | null;
}

interface ActivityLogRow {
  id: string;
  project_id: string;
  actor: string;
  action: string;
  details: string;
  created_at: Date | string;
}

interface IndexerSummaryRow {
  region: string;
  indexed_trees_count: string | number;
  verified_trees_count: string | number;
  latest_progress_update_at: Date | string | null;
}

function toIsoString(value: Date | string | null | undefined): string {
  if (!value) return new Date().toISOString();
  return value instanceof Date ? value.toISOString() : String(value);
}

function mapMilestoneRow(row: MilestoneRow): AdminProjectMilestone {
  return {
    id: row.id,
    projectId: row.project_id,
    title: row.title,
    status: row.status,
    targetDate: row.target_date,
    completedAt: row.completed_at ? toIsoString(row.completed_at) : null,
    rewardAllocationUsd: Number(row.reward_allocation_usd ?? 0),
    indexerTxHash: row.indexer_tx_hash,
  };
}

function mapActivityRow(row: ActivityLogRow): AdminActivityLogEntry {
  return {
    id: row.id,
    timestamp: toIsoString(row.created_at),
    actor: row.actor,
    action: row.action,
    details: row.details,
  };
}

function mapProjectRow(
  row: AdminProjectRow,
  milestones: AdminProjectMilestone[],
  activityLog: AdminActivityLogEntry[],
  indexerSummary?: AdminProjectIndexerSummary
): AdminProjectDetail {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    description: row.description,
    type: row.project_type,
    lifecycleStatus: row.lifecycle_status,
    location: row.location,
    country: row.country,
    region: row.region,
    developer: row.developer,
    methodology: row.methodology,
    registry: row.registry,
    registryProjectId: row.registry_project_id,
    vintageYear: Number(row.vintage_year),
    startDate: row.start_date,
    expectedCreditingEndDate: row.expected_crediting_end_date,
    pricePerTonUsd: Number(row.price_per_ton_usd ?? 0),
    availableSupplyTons: Number(row.available_supply_tons ?? 0),
    totalIssuedTons: Number(row.total_issued_tons ?? 0),
    bufferPoolPercent: Number(row.buffer_pool_percent ?? 0),
    estimatedAnnualRemovalTons: Number(row.estimated_annual_removal_tons ?? 0),
    riskRating: row.risk_rating,
    coBenefits: Array.isArray(row.co_benefits) ? row.co_benefits : [],
    tags: Array.isArray(row.tags) ? row.tags : [],
    verificationEnabled: Boolean(row.verification_enabled),
    verificationNotes: row.verification_notes ?? '',
    revisionNotes: row.revision_notes ?? null,
    rewardPoolAllocationUsd: Number(row.reward_pool_allocation_usd ?? 0),
    rewardPoolAsset: row.reward_pool_asset ?? 'USDC',
    lastUpdatedAt: toIsoString(row.updated_at),
    lastUpdatedBy: row.last_updated_by ?? 'System',
    mrvDocuments: Array.isArray(row.mrv_documents) ? row.mrv_documents : [],
    creditIssuanceHistory: Array.isArray(row.credit_issuance_history)
      ? row.credit_issuance_history
      : [],
    activityLog,
    milestones,
    indexerSummary,
  };
}

async function fetchIndexerSummaryByRegions(
  regions: string[]
): Promise<Map<string, AdminProjectIndexerSummary>> {
  const summaryMap = new Map<string, AdminProjectIndexerSummary>();
  if (regions.length === 0) {
    return summaryMap;
  }

  try {
    const pool = getPool();
    const { rows } = await pool.query<IndexerSummaryRow>(
      `
      SELECT
        t.region,
        COUNT(t.id) AS indexed_trees_count,
        COUNT(t.id) FILTER (WHERE t.status IN ('verified', 'completed')) AS verified_trees_count,
        MAX(pu.created_at) AS latest_progress_update_at
      FROM trees t
      LEFT JOIN progress_updates pu ON pu.tree_id = t.id
      WHERE t.deleted_at IS NULL
        AND t.region = ANY($1::text[])
      GROUP BY t.region
      `,
      [regions]
    );

    for (const row of rows) {
      summaryMap.set(row.region, {
        indexedTreesCount: Number(row.indexed_trees_count ?? 0),
        verifiedTreesCount: Number(row.verified_trees_count ?? 0),
        latestProgressUpdateAt: row.latest_progress_update_at
          ? toIsoString(row.latest_progress_update_at)
          : null,
        latestContractEventLedger: null,
      });
    }
  } catch {
    // Indexer tables may not be populated in all environments; degrade gracefully.
  }

  return summaryMap;
}

export interface ListAdminProjectsFilters {
  search?: string;
  lifecycleStatus?: string;
  projectType?: string;
  riskRating?: string;
}

export async function listAdminProjects(
  filters?: ListAdminProjectsFilters
): Promise<AdminProjectDetail[]> {
  const pool = getPool();
  const conditions: string[] = ['deleted_at IS NULL'];
  const params: unknown[] = [];

  if (filters?.lifecycleStatus && filters.lifecycleStatus !== 'all') {
    params.push(filters.lifecycleStatus);
    conditions.push(`lifecycle_status = $${params.length}`);
  }
  if (filters?.projectType && filters.projectType !== 'all') {
    params.push(filters.projectType);
    conditions.push(`project_type = $${params.length}`);
  }
  if (filters?.riskRating && filters.riskRating !== 'all') {
    params.push(filters.riskRating);
    conditions.push(`risk_rating = $${params.length}`);
  }
  if (filters?.search && filters.search.trim().length > 0) {
    params.push(`%${filters.search.trim()}%`);
    conditions.push(
      `(name ILIKE $${params.length} OR id ILIKE $${params.length} OR country ILIKE $${params.length} OR developer ILIKE $${params.length})`
    );
  }

  const { rows: projectRows } = await pool.query<AdminProjectRow>(
    `SELECT * FROM admin_projects WHERE ${conditions.join(' AND ')} ORDER BY updated_at DESC`,
    params
  );

  if (projectRows.length === 0) {
    return [];
  }

  const projectIds = projectRows.map((row) => row.id);
  const regions = Array.from(new Set(projectRows.map((row) => row.region).filter(Boolean)));

  const [milestonesRes, activityRes, indexerSummaryMap] = await Promise.all([
    pool.query<MilestoneRow>(
      `SELECT * FROM admin_project_milestones WHERE project_id = ANY($1::text[]) ORDER BY target_date ASC NULLS LAST`,
      [projectIds]
    ),
    pool.query<ActivityLogRow>(
      `SELECT * FROM admin_project_activity_logs WHERE project_id = ANY($1::text[]) ORDER BY created_at DESC`,
      [projectIds]
    ),
    fetchIndexerSummaryByRegions(regions),
  ]);

  const milestonesByProject = new Map<string, AdminProjectMilestone[]>();
  for (const row of milestonesRes.rows) {
    const list = milestonesByProject.get(row.project_id) ?? [];
    list.push(mapMilestoneRow(row));
    milestonesByProject.set(row.project_id, list);
  }

  const activityByProject = new Map<string, AdminActivityLogEntry[]>();
  for (const row of activityRes.rows) {
    const list = activityByProject.get(row.project_id) ?? [];
    list.push(mapActivityRow(row));
    activityByProject.set(row.project_id, list);
  }

  return projectRows.map((row) =>
    mapProjectRow(
      row,
      milestonesByProject.get(row.id) ?? [],
      activityByProject.get(row.id) ?? [],
      indexerSummaryMap.get(row.region)
    )
  );
}

export async function getAdminProjectById(projectId: string): Promise<AdminProjectDetail | null> {
  const pool = getPool();
  const { rows } = await pool.query<AdminProjectRow>(
    `SELECT * FROM admin_projects WHERE id = $1 AND deleted_at IS NULL LIMIT 1`,
    [projectId]
  );

  if (rows.length === 0) {
    return null;
  }

  const projectRow = rows[0];
  const [milestonesRes, activityRes, indexerSummaryMap] = await Promise.all([
    pool.query<MilestoneRow>(
      `SELECT * FROM admin_project_milestones WHERE project_id = $1 ORDER BY target_date ASC NULLS LAST`,
      [projectId]
    ),
    pool.query<ActivityLogRow>(
      `SELECT * FROM admin_project_activity_logs WHERE project_id = $1 ORDER BY created_at DESC`,
      [projectId]
    ),
    fetchIndexerSummaryByRegions(projectRow.region ? [projectRow.region] : []),
  ]);

  return mapProjectRow(
    projectRow,
    milestonesRes.rows.map(mapMilestoneRow),
    activityRes.rows.map(mapActivityRow),
    indexerSummaryMap.get(projectRow.region)
  );
}

export async function updateAdminProject(
  projectId: string,
  input: AdminProjectPatchInput
): Promise<AdminProjectDetail | null> {
  const pool = getPool();
  const existing = await getAdminProjectById(projectId);
  if (!existing) {
    return null;
  }

  const actor = input.actor ?? 'Admin User';
  const sets: string[] = ['updated_at = NOW()', `last_updated_by = $2`];
  const params: unknown[] = [projectId, actor];

  const pushSet = (column: string, value: unknown) => {
    params.push(value);
    sets.push(`${column} = $${params.length}`);
  };

  let auditAction = 'Updated project';
  let auditDetails = input.reason ?? 'Updated project metadata.';

  if (input.action === 'approve') {
    pushSet('lifecycle_status', 'Approved');
    pushSet('verification_enabled', true);
    pushSet('revision_notes', null);
    auditAction = 'Approved project';
    auditDetails = input.reason ?? 'Project approved and verification enabled.';
  } else if (input.action === 'request_revision') {
    const notes = (input.revisionNotes ?? input.reason ?? '').trim();
    pushSet('lifecycle_status', 'Under Review');
    pushSet('verification_enabled', false);
    pushSet('revision_notes', notes);
    auditAction = 'Requested revision';
    auditDetails = notes;
  } else if (input.action === 'pause') {
    pushSet('lifecycle_status', 'Paused');
    auditAction = 'Paused project';
    auditDetails = input.reason ?? 'Project paused by admin.';
  } else if (input.action === 'archive') {
    pushSet('lifecycle_status', 'Archived');
    auditAction = 'Archived project';
    auditDetails = input.reason ?? 'Project archived by admin.';
  } else if (input.action === 'delete') {
    sets.push('deleted_at = NOW()');
    auditAction = 'Deleted project';
    auditDetails = input.reason ?? 'Project soft-deleted by admin.';
  } else if (input.action === 'allocate_reward_pool') {
    const asset = input.rewardPoolAsset ?? existing.rewardPoolAsset ?? 'USDC';
    pushSet('reward_pool_allocation_usd', input.rewardPoolAllocationUsd);
    pushSet('reward_pool_asset', asset);
    auditAction = 'Allocated reward pool';
    auditDetails = `Allocated $${input.rewardPoolAllocationUsd?.toLocaleString('en-US')} (${asset}) to reward pool.`;
  }

  // Apply explicit field overrides when provided
  if (input.name !== undefined) pushSet('name', input.name);
  if (input.slug !== undefined) pushSet('slug', input.slug);
  if (input.description !== undefined) pushSet('description', input.description);
  if (input.type !== undefined) pushSet('project_type', input.type);
  if (input.lifecycleStatus !== undefined && !input.action) {
    pushSet('lifecycle_status', input.lifecycleStatus);
  }
  if (input.location !== undefined) pushSet('location', input.location);
  if (input.country !== undefined) pushSet('country', input.country);
  if (input.region !== undefined) pushSet('region', input.region);
  if (input.developer !== undefined) pushSet('developer', input.developer);
  if (input.methodology !== undefined) pushSet('methodology', input.methodology);
  if (input.registry !== undefined) pushSet('registry', input.registry);
  if (input.registryProjectId !== undefined) pushSet('registry_project_id', input.registryProjectId);
  if (input.vintageYear !== undefined) pushSet('vintage_year', input.vintageYear);
  if (input.startDate !== undefined) pushSet('start_date', input.startDate);
  if (input.expectedCreditingEndDate !== undefined) {
    pushSet('expected_crediting_end_date', input.expectedCreditingEndDate);
  }
  if (input.pricePerTonUsd !== undefined) pushSet('price_per_ton_usd', input.pricePerTonUsd);
  if (input.availableSupplyTons !== undefined) {
    pushSet('available_supply_tons', input.availableSupplyTons);
  }
  if (input.totalIssuedTons !== undefined) pushSet('total_issued_tons', input.totalIssuedTons);
  if (input.bufferPoolPercent !== undefined) pushSet('buffer_pool_percent', input.bufferPoolPercent);
  if (input.estimatedAnnualRemovalTons !== undefined) {
    pushSet('estimated_annual_removal_tons', input.estimatedAnnualRemovalTons);
  }
  if (input.riskRating !== undefined) pushSet('risk_rating', input.riskRating);
  if (input.coBenefits !== undefined) pushSet('co_benefits', JSON.stringify(input.coBenefits));
  if (input.tags !== undefined) pushSet('tags', JSON.stringify(input.tags));
  if (input.verificationEnabled !== undefined && !input.action) {
    pushSet('verification_enabled', input.verificationEnabled);
  }
  if (input.verificationNotes !== undefined) pushSet('verification_notes', input.verificationNotes);
  if (input.revisionNotes !== undefined && input.action !== 'request_revision') {
    pushSet('revision_notes', input.revisionNotes);
  }
  if (input.rewardPoolAllocationUsd !== undefined && input.action !== 'allocate_reward_pool') {
    pushSet('reward_pool_allocation_usd', input.rewardPoolAllocationUsd);
  }
  if (input.rewardPoolAsset !== undefined && input.action !== 'allocate_reward_pool') {
    pushSet('reward_pool_asset', input.rewardPoolAsset);
  }

  await pool.query(
    `UPDATE admin_projects SET ${sets.join(', ')} WHERE id = $1 AND deleted_at IS NULL`,
    params
  );

  const activityId = `act-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  await pool.query(
    `INSERT INTO admin_project_activity_logs (id, project_id, actor, action, details) VALUES ($1, $2, $3, $4, $5)`,
    [activityId, projectId, actor, auditAction, auditDetails]
  );

  if (input.action === 'delete') {
    return {
      ...existing,
      lifecycleStatus: 'Archived',
      lastUpdatedAt: new Date().toISOString(),
      lastUpdatedBy: actor,
    };
  }

  return getAdminProjectById(projectId);
}
