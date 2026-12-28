import type { Pool } from 'pg';
import { isSurvivalSummary, type SurvivalSummary } from './survival-badges';

/** Count final outcomes for active trees with a verification timestamp. */
export async function getPlanterSurvival(
  pool: Pick<Pool, 'query'>,
  planterId: number
): Promise<SurvivalSummary | null> {
  const result = await pool.query<{ survived: string; assessed: string }>(
    `SELECT COUNT(t.id) FILTER (WHERE t.status = 'completed') AS survived,
            COUNT(t.id) AS assessed
       FROM planters p
       LEFT JOIN trees t ON t.planter_id = p.id
         AND t.deleted_at IS NULL
         AND t.verified_at IS NOT NULL
         AND t.status IN ('completed', 'failed')
      WHERE p.id = $1 AND p.deleted_at IS NULL
      GROUP BY p.id`,
    [planterId]
  );
  if (!result.rows.length) return null;
  const summary = {
    survived: Number(result.rows[0].survived),
    assessed: Number(result.rows[0].assessed),
  };
  if (!isSurvivalSummary(summary)) throw new Error('Invalid database survival counts');
  return summary;
}
