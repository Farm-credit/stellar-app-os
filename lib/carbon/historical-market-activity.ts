/**
 * Postgres source of carbon market activity for the historical API (#1285).
 *
 * Reads settled purchases (`credit_purchase_batches`, status 'submitted') and
 * retirements (`retirement_receipts`), pre-aggregated per buyer, project and
 * UTC day. Buyer wallets are used only to count distinct buyers and never
 * leave the server.
 */
import type { Pool } from 'pg';
import type { MarketActivity, MarketActivitySource } from './historical-analytics';

/** Hard cap on aggregated rows per request. */
const MAX_ROWS = 100_000;

const ACTIVITY_CTE = `
  WITH activity AS (
    SELECT buyer_wallet AS buyer, project_id, NULL::text AS project_type,
           quantity::numeric AS purchased, 0::numeric AS retired, created_at AS at
      FROM credit_purchase_batches
     WHERE status = 'submitted'
    UNION ALL
    SELECT buyer_wallet, project_id, project_type,
           0::numeric, credit_amount, created_at
      FROM retirement_receipts
  )`;

interface DayRow {
  day: string;
  buyer: string;
  project_id: string;
  project_type: string | null;
  purchased: string | number;
  retired: string | number;
}

interface FirstRow {
  buyer: string;
  project_id: string;
  project_type: string | null;
  first_day: string;
}

/** `YYYY-MM-DD` → the following day as an ISO timestamp (exclusive bound). */
function dayAfter(day: string): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000).toISOString();
}

export function createPgMarketActivitySource(pool: Pick<Pool, 'query'>): MarketActivitySource {
  return {
    async load(from: string, to: string): Promise<MarketActivity> {
      const end = dayAfter(to);
      const [days, firsts] = await Promise.all([
        pool.query<DayRow>(
          `${ACTIVITY_CTE}
           SELECT to_char(at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day, buyer, project_id,
                  project_type, sum(purchased) AS purchased, sum(retired) AS retired
             FROM activity
            WHERE at >= $1 AND at < $2
            GROUP BY 1, 2, 3, 4
            LIMIT ${MAX_ROWS}`,
          [`${from}T00:00:00.000Z`, end]
        ),
        pool.query<FirstRow>(
          `${ACTIVITY_CTE}
           SELECT buyer, project_id, project_type,
                  to_char(min(at) AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS first_day
             FROM activity
            WHERE at < $1
            GROUP BY 1, 2, 3`,
          [end]
        ),
      ]);
      if (days.rows.length >= MAX_ROWS) {
        console.warn('[carbon/historical] market activity truncated at', MAX_ROWS, 'rows');
      }
      return {
        rows: days.rows.map((row) => ({
          day: row.day,
          buyer: row.buyer,
          projectId: row.project_id,
          projectType: row.project_type,
          purchased: Number(row.purchased),
          retired: Number(row.retired),
        })),
        firstSeen: firsts.rows.map((row) => ({
          buyer: row.buyer,
          projectId: row.project_id,
          projectType: row.project_type,
          firstDay: row.first_day,
        })),
      };
    },
  };
}
