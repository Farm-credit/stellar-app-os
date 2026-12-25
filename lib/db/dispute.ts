import { getPool } from './client';

export type DisputeStatus = 'open' | 'resolved' | 'cancelled';

export interface DisputeRow {
  id: string;
  tree_id: string;
  opened_by: string;
  reason: string;
  status: DisputeStatus;
  transaction_hash: string | null;
  created_at: Date;
  updated_at: Date;
}

export interface InsertOpenDisputeInput {
  treeId: string;
  openedBy: string;
  reason: string;
  transactionHash: string | null;
}

export interface InsertOpenDisputeResult {
  dispute: DisputeRow;
  created: boolean;
}

const DISPUTE_COLUMNS = `
  id,
  tree_id,
  opened_by,
  reason,
  status,
  transaction_hash,
  created_at,
  updated_at
`;

function mapDisputeRow(row: Record<string, unknown>): DisputeRow {
  return {
    id: String(row.id),
    tree_id: String(row.tree_id),
    opened_by: String(row.opened_by),
    reason: String(row.reason),
    status: String(row.status) as DisputeStatus,
    transaction_hash:
      row.transaction_hash === null || row.transaction_hash === undefined
        ? null
        : String(row.transaction_hash),
    created_at: row.created_at instanceof Date ? row.created_at : new Date(String(row.created_at)),
    updated_at: row.updated_at instanceof Date ? row.updated_at : new Date(String(row.updated_at)),
  };
}

function isUniqueViolation(error: unknown): boolean {
  if (!error || typeof error !== 'object') {
    return false;
  }
  const code = (error as { code?: unknown }).code;
  return code === '23505';
}

export async function findOpenDisputeByTree(treeId: string): Promise<DisputeRow | null> {
  const pool = getPool();
  const result = await pool.query(
    `SELECT ${DISPUTE_COLUMNS}
       FROM disputes
      WHERE tree_id = $1
        AND status = 'open'
      ORDER BY created_at DESC
      LIMIT 1`,
    [treeId],
  );

  if (result.rows.length === 0) {
    return null;
  }

  return mapDisputeRow(result.rows[0] as Record<string, unknown>);
}

export async function insertOpenDispute(
  input: InsertOpenDisputeInput,
): Promise<InsertOpenDisputeResult> {
  const pool = getPool();

  try {
    const result = await pool.query(
      `INSERT INTO disputes (tree_id, opened_by, reason, status, transaction_hash)
       VALUES ($1, $2, $3, 'open', $4)
       RETURNING ${DISPUTE_COLUMNS}`,
      [input.treeId, input.openedBy, input.reason, input.transactionHash],
    );

    return {
      dispute: mapDisputeRow(result.rows[0] as Record<string, unknown>),
      created: true,
    };
  } catch (error) {
    if (!isUniqueViolation(error)) {
      throw error;
    }

    const existing = await findOpenDisputeByTree(input.treeId);
    if (!existing) {
      throw error;
    }

    return { dispute: existing, created: false };
  }
}