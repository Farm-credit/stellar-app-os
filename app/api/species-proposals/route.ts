import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getPool } from '@/lib/db/client';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const querySchema = z.object({
  status: z.enum(['active', 'passed', 'rejected', 'executed']).optional(),
});

interface SpeciesProposalRow {
  id: number | string;
  slug: string;
  name: string;
  co2_scaled: number | string | bigint;
  maturity_years: number | string;
  proposer_address: string;
  votes_for: number | string | bigint;
  votes_against: number | string | bigint;
  status: 'active' | 'passed' | 'rejected' | 'executed';
  created_at: Date | string | number;
  voting_ends_at: Date | string | number;
  tx_hash: string | null;
  executed_at: Date | string | null;
}

export interface SerializedSpeciesProposal {
  id: number;
  slug: string;
  name: string;
  co2_scaled: string;
  maturity_years: number;
  proposer_address: string;
  votes_for: string;
  votes_against: string;
  status: 'active' | 'passed' | 'rejected' | 'executed';
  created_at: string;
  voting_ends_at: string;
  tx_hash: string | null;
  executed_at: string | null;
}

function serializeTimestamp(value: Date | string | number): string {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'number') return new Date(value * 1000).toISOString();
  return value;
}

function serializeBigInt(value: number | string | bigint): string {
  return BigInt(value).toString();
}

export async function GET(request: Request): Promise<NextResponse> {
  const { searchParams } = new URL(request.url);
  const rawStatus = searchParams.get('status') ?? undefined;
  const parsed = querySchema.safeParse({ status: rawStatus });

  if (!parsed.success) {
    return NextResponse.json(
      {
        error: 'Invalid query parameters',
        details: parsed.error.issues.map((issue) => ({
          field: issue.path.join('.'),
          message: issue.message,
        })),
      },
      { status: 400 }
    );
  }

  try {
    const pool = getPool();
    const params: string[] = [];
    let whereClause = '';
    if (parsed.data.status) {
      params.push(parsed.data.status);
      whereClause = 'WHERE status = $1';
    }

    const result = await pool.query<SpeciesProposalRow>(
      `SELECT
         id,
         slug,
         name,
         co2_scaled,
         maturity_years,
         proposer_address,
         votes_for,
         votes_against,
         status,
         created_at,
         voting_ends_at,
         tx_hash,
         executed_at
       FROM species_proposals
       ${whereClause}
       ORDER BY created_at DESC, id DESC`,
      params
    );

    const proposals: SerializedSpeciesProposal[] = result.rows.map((row) => ({
      id: Number(row.id),
      slug: row.slug,
      name: row.name,
      co2_scaled: serializeBigInt(row.co2_scaled),
      maturity_years: Number(row.maturity_years),
      proposer_address: row.proposer_address,
      votes_for: serializeBigInt(row.votes_for),
      votes_against: serializeBigInt(row.votes_against),
      status: row.status,
      created_at: serializeTimestamp(row.created_at),
      voting_ends_at: serializeTimestamp(row.voting_ends_at),
      tx_hash: row.tx_hash ?? null,
      executed_at: row.executed_at ? serializeTimestamp(row.executed_at) : null,
    }));

    return NextResponse.json({ proposals }, { status: 200 });
  } catch (error) {
    console.error('[api/species-proposals] GET failed:', error);
    return NextResponse.json({ error: 'Failed to load species proposals' }, { status: 500 });
  }
}
