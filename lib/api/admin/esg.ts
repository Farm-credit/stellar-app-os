import type { Pool } from 'pg';
import { getPool } from '@/lib/db/client';

export interface CorporateEsgData {
  treesFunded: number;
  co2SequesteredTonnes: number;
  biodiversityScore: number;
  engagedEmployees: number;
}

type QueryablePool = Pick<Pool, 'query'>;

function toNumber(value: unknown): number {
  if (value === null || value === undefined) return 0;
  const num = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(num) ? num : 0;
}

export async function getCorporateEsgData(
  pool: QueryablePool = getPool()
): Promise<CorporateEsgData> {
  const [treesResult, projectsResult] = await Promise.all([
    pool.query(
      `SELECT COUNT(*)::int AS trees_funded
       FROM trees
       WHERE deleted_at IS NULL
         AND status IN ('funded', 'planted', 'verified', 'completed')`
    ),
    pool.query(
      `SELECT
         COALESCE(SUM(CASE WHEN lifecycle_status = 'Approved' THEN estimated_annual_removal_tons ELSE 0 END), 0)::text AS co2_sequestered,
         COALESCE(AVG(LEAST(jsonb_array_length(co_benefits), 5) * 20), 0)::text AS biodiversity_score
       FROM admin_projects
       WHERE deleted_at IS NULL`
    ),
  ]);

  const trees = (treesResult as { rows?: Record<string, unknown>[] } | undefined)?.rows?.[0] ?? {};
  const projects =
    (projectsResult as { rows?: Record<string, unknown>[] } | undefined)?.rows?.[0] ?? {};

  return {
    treesFunded: toNumber(trees.trees_funded ?? trees.treesFunded ?? 0),
    co2SequesteredTonnes: toNumber(projects.co2_sequestered ?? projects.co2SequesteredTonnes ?? 0),
    biodiversityScore: toNumber(projects.biodiversity_score ?? projects.biodiversityScore ?? 0),
    engagedEmployees: toNumber(projects.engaged_employees ?? projects.engagedEmployees ?? 0),
  };
}

export default getCorporateEsgData;
