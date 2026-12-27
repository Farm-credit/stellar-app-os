import { getPool } from '@/lib/db/client';

export type CreditInventoryEventType = 'purchase' | 'retirement';

export interface ApplyCreditInventoryChangeInput {
  projectId: string;
  quantity: number;
  transactionHash: string;
  type: CreditInventoryEventType;
}

export interface ProjectInventorySnapshot {
  id: string;
  availableSupply: number;
  retiredSupply: number;
  updatedAt: string;
}

export interface ApplyCreditInventoryChangeResult {
  applied: boolean;
  project: ProjectInventorySnapshot | null;
}

interface InventoryError extends Error {
  code?: string;
}

function withCode(message: string, code: string): InventoryError {
  const error = new Error(message) as InventoryError;
  error.code = code;
  return error;
}

export async function applyCreditInventoryChange(
  input: ApplyCreditInventoryChangeInput
): Promise<ApplyCreditInventoryChangeResult> {
  const { projectId, quantity, transactionHash, type } = input;
  if (!Number.isFinite(quantity) || quantity <= 0) {
    throw new Error('Inventory change quantity must be positive');
  }

  const client = await getPool().connect();
  try {
    await client.query('BEGIN');

    const inserted = await client.query<{ id: number }>(
      `INSERT INTO carbon_project_inventory_events (project_id, event_type, quantity, tx_hash)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (tx_hash) DO NOTHING
       RETURNING id`,
      [projectId, type, quantity, transactionHash]
    );

    if (inserted.rowCount === 0) {
      await client.query('COMMIT');
      return { applied: false, project: null };
    }

    const updateSql =
      type === 'purchase'
        ? `UPDATE carbon_projects
              SET available_supply = GREATEST(available_supply - $2, 0),
                  updated_at = NOW()
            WHERE id = $1
            RETURNING id, available_supply, retired_supply, updated_at`
        : `UPDATE carbon_projects
              SET retired_supply = retired_supply + $2,
                  updated_at = NOW()
            WHERE id = $1
            RETURNING id, available_supply, retired_supply, updated_at`;

    const updated = await client.query<{
      id: string;
      available_supply: string | number;
      retired_supply: string | number;
      updated_at: Date | string;
    }>(updateSql, [projectId, quantity]);

    if (updated.rowCount === 0) {
      throw withCode(`Carbon project not found: ${projectId}`, 'PROJECT_NOT_FOUND');
    }

    await client.query('COMMIT');
    const row = updated.rows[0];
    return {
      applied: true,
      project: {
        id: row.id,
        availableSupply: Number(row.available_supply),
        retiredSupply: Number(row.retired_supply),
        updatedAt: new Date(row.updated_at).toISOString(),
      },
    };
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // Ignore rollback failures and surface the original error.
    }
    throw error;
  } finally {
    client.release();
  }
}
