import { NextResponse } from 'next/server';
import { verifiedWallet } from '@/lib/recurring-tree/auth';
import { getPool } from '@/lib/db/client';
import { forestSummary, type ForestTree } from '@/lib/trees/my-forest';

export const runtime = 'nodejs';

export async function GET(request: Request) {
  const wallet = await verifiedWallet(request);
  if (!wallet) return NextResponse.json({ error: 'Wallet verification required' }, { status: 401 });
  try {
    const { rows } = await getPool().query<ForestTree>(
      `SELECT t.id::text AS id, t.tree_ref AS "treeId",
              COALESCE(sc.common_name, 'Unknown species') AS species,
              t.region, t.status,
              CASE WHEN t.status = 'failed' THEN 'Failed'
                   WHEN t.status = 'funded' THEN 'Awaiting planting'
                   ELSE 'Health not assessed' END AS health,
              c.height_cm::float8 AS "heightCm",
              ARRAY[t.lat::float8, t.lng::float8] AS location,
              t.created_at::text AS "sponsoredAt", credits.co2 AS "co2Kg"
         FROM trees t
         LEFT JOIN species_catalogue sc ON sc.slug = t.species_slug
         LEFT JOIN LATERAL (
           SELECT height_cm FROM tree_monthly_checkins
            WHERE tree_id IN (t.id::text, t.tree_ref) AND verification_status = 'verified'
            ORDER BY checkin_month DESC LIMIT 1
         ) c ON TRUE
         LEFT JOIN LATERAL (
           SELECT SUM(measured_delta_kg)::float8 AS co2 FROM field_credit_issuances
            WHERE tree_id = t.id AND sponsor_wallet = $1 AND status = 'confirmed'
         ) credits ON TRUE
        WHERE t.sponsor_wallet = $1 AND t.deleted_at IS NULL
        ORDER BY t.tree_ref`,
      [wallet]
    );
    return NextResponse.json(
      { trees: rows, summary: forestSummary(rows) },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (error) {
    console.error('[my-forest] Unable to load sponsor trees', error);
    return NextResponse.json({ error: 'Unable to load your forest' }, { status: 503 });
  }
}
