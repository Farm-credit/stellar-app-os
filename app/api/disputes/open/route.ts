import { NextResponse } from 'next/server';
import { z } from 'zod';
import type { OpenDisputeRequest } from '@/lib/types/dispute';
import { getPool } from '@/lib/db/pool';
import { freezeEscrowForDispute } from '@/lib/soroban/escrow-freeze';

const openDisputeSchema = z.object({
  treeId: z.coerce.number().int().positive(),
  sponsorPublicKey: z
    .string()
    .min(56)
    .max(56)
    .regex(/^G[A-Z2-7]{55}$/, 'Invalid Stellar public key'),
  evidenceCid: z
    .string()
    .regex(/^[0-9a-fA-F]{64}$/, 'evidenceCid must be a 32-byte hex hash (64 chars)'),
  network: z.enum(['testnet', 'mainnet']),
});

type DisputeRow = {
  id: string;
  tree_id: number;
  sponsor_public_key: string;
  evidence_cid: string;
  network: string;
  status: string;
  transaction_hash: string | null;
  created_at: string;
};

/** POST /api/disputes/open — sponsor opens a verification dispute (#469). */
export async function POST(request: Request) {
  let rawBody: unknown;

  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const parsed = openDisputeSchema.safeParse(rawBody);
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0];
    const field = firstIssue?.path?.join('.') || 'body';
    return NextResponse.json(
      {
        error: 'VALIDATION_ERROR',
        field,
        message: firstIssue?.message ?? 'Invalid request body',
      },
      { status: 400 }
    );
  }

  const body: OpenDisputeRequest = parsed.data;
  const { treeId, sponsorPublicKey, evidenceCid, network } = body;

  let pool;
  try {
    pool = getPool();
  } catch (err) {
    console.error('[disputes/open] database pool unavailable', err);
    return NextResponse.json({ error: 'DATABASE_UNAVAILABLE' }, { status: 503 });
  }

  // Idempotency / duplicate check: an open dispute already exists for this tree.
  try {
    const existing = await pool.query<DisputeRow>(
      `SELECT id, tree_id, sponsor_public_key, evidence_cid, network, status, transaction_hash, created_at
         FROM disputes
        WHERE tree_id = $1 AND status = 'open'
        ORDER BY created_at DESC
        LIMIT 1`,
      [treeId]
    );

    if (existing.rows.length > 0) {
      const row = existing.rows[0];
      return NextResponse.json(
        {
          disputeId: row.id,
          transactionHash: row.transaction_hash,
          treeId: row.tree_id,
          status: 'dispute_opened',
          idempotent: true,
          message: 'An open dispute already exists for this tree',
        },
        { status: 200 }
      );
    }
  } catch (err) {
    console.error('[disputes/open] failed to query existing disputes', err);
    return NextResponse.json({ error: 'DATABASE_ERROR' }, { status: 500 });
  }

  // Invoke the Soroban escrow freeze contract.
  let freezeResult;
  try {
    freezeResult = await freezeEscrowForDispute({
      treeId,
      sponsorPublicKey,
      evidenceCid,
      network,
    });
  } catch (err) {
    console.error('[disputes/open] Soroban escrow freeze failed', err);
    return NextResponse.json(
      {
        error: 'CONTRACT_INVOCATION_FAILED',
        message: err instanceof Error ? err.message : 'Failed to freeze escrow on Soroban',
      },
      { status: 502 }
    );
  }

  const transactionHash = freezeResult.transactionHash ?? null;
  const unsignedXdr = freezeResult.unsignedXdr ?? null;

  if (!transactionHash && !unsignedXdr) {
    return NextResponse.json(
      { error: 'CONTRACT_INVOCATION_FAILED', message: 'No transaction hash or XDR returned' },
      { status: 502 }
    );
  }

  // Persist the dispute row with status = 'open'.
  let inserted: DisputeRow;
  try {
    const result = await pool.query<DisputeRow>(
      `INSERT INTO disputes (tree_id, sponsor_public_key, evidence_cid, network, status, transaction_hash)
       VALUES ($1, $2, $3, $4, 'open', $5)
       RETURNING id, tree_id, sponsor_public_key, evidence_cid, network, status, transaction_hash, created_at`,
      [treeId, sponsorPublicKey, evidenceCid, network, transactionHash]
    );
    inserted = result.rows[0];
  } catch (err: unknown) {
    // Handle unique constraint race (duplicate open dispute inserted concurrently).
    const code = (err as { code?: string })?.code;
    if (code === '23505') {
      try {
        const existing = await pool.query<DisputeRow>(
          `SELECT id, tree_id, sponsor_public_key, evidence_cid, network, status, transaction_hash, created_at
             FROM disputes
            WHERE tree_id = $1 AND status = 'open'
            ORDER BY created_at DESC
            LIMIT 1`,
          [treeId]
        );
        if (existing.rows.length > 0) {
          const row = existing.rows[0];
          return NextResponse.json(
            {
              disputeId: row.id,
              transactionHash: row.transaction_hash,
              treeId: row.tree_id,
              status: 'dispute_opened',
              idempotent: true,
              message: 'An open dispute already exists for this tree',
            },
            { status: 200 }
          );
        }
      } catch (queryErr) {
        console.error('[disputes/open] failed to resolve duplicate dispute', queryErr);
      }
      return NextResponse.json(
        { error: 'DISPUTE_ALREADY_OPEN', message: 'An open dispute already exists for this tree' },
        { status: 409 }
      );
    }

    console.error('[disputes/open] failed to insert dispute', err);
    return NextResponse.json({ error: 'DATABASE_ERROR' }, { status: 500 });
  }

  return NextResponse.json(
    {
      disputeId: inserted.id,
      transactionHash: inserted.transaction_hash,
      unsignedXdr: transactionHash ? undefined : unsignedXdr,
      treeId: inserted.tree_id,
      status: 'dispute_opened',
      message: 'Fund release paused pending DAO arbitration vote',
    },
    { status: 201 }
  );
}