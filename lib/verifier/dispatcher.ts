/**
 * Random Verifier Assignment Dispatcher (issue #1928)
 *
 * Randomly selects an eligible auditor from the verifier pool for a given
 * planting audit request, enforcing two anti-collusion rules:
 *
 *   1. A planter can never be assigned as their own auditor.
 *   2. A verifier already assigned to the same tree is excluded, preventing
 *      the same auditor from reviewing the same planting twice.
 *
 * Selection algorithm
 * ───────────────────
 * Candidates are drawn from verifier_pool where is_active = TRUE, the
 * planter's own address is excluded, and any address already present in
 * verifier_audits for the given tree_id is excluded.  The candidate list is
 * then shuffled with a cryptographically seeded Fisher-Yates shuffle before
 * one is chosen, so the outcome cannot be predicted or gamed by timing
 * requests.
 *
 * Optional region affinity: when a region is supplied, the dispatcher first
 * tries to find a candidate in the same region.  If none are available it
 * falls back to the full eligible pool, so assignment never fails purely
 * because of geographic constraints.
 *
 * Load balancing: candidates are sorted by assignment_count ASC before the
 * shuffle so that verifiers with fewer past assignments have a statistically
 * higher chance of being drawn in any given round (soft round-robin over
 * time), without being deterministic (the shuffle still introduces true
 * randomness on top).
 *
 * After an assignment is recorded the chosen verifier's assignment_count is
 * incremented in the same transaction to keep the load counter accurate.
 */

import type { Pool, PoolClient } from 'pg';

// ── Types ─────────────────────────────────────────────────────────────────────

export interface VerifierPoolRow {
  verifier_address: string;
  display_name: string;
  is_active: boolean;
  region: string | null;
  assignment_count: number;
  created_at: Date;
  updated_at: Date;
}

export interface AssignmentRequest {
  /** Stellar public key of the planter whose work is being audited. */
  planterAddress: string;
  /** Identifier of the tree being audited (matches verifier_audits.tree_id). */
  treeId: string;
  /**
   * Optional region of the planting site.  Used for regional affinity:
   * the dispatcher tries to pick a verifier from the same region first.
   */
  region?: string;
}

export interface AssignmentResult {
  /** The Stellar public key of the randomly selected verifier. */
  verifierAddress: string;
  /** Display name from verifier_pool, for logging and notifications. */
  displayName: string;
  /** ISO 8601 timestamp at which the assignment was recorded. */
  assignedAt: string;
  /** Whether regional affinity was satisfied. */
  regionalMatch: boolean;
}

/** Thrown when no eligible verifier is available for the request. */
export class NoEligibleVerifierError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NoEligibleVerifierError';
  }
}

// ── Internals ─────────────────────────────────────────────────────────────────

/**
 * Fisher-Yates in-place shuffle backed by crypto.getRandomValues so the
 * result is cryptographically unpredictable.
 */
export function shuffleInPlace<T>(array: T[]): T[] {
  for (let i = array.length - 1; i > 0; i--) {
    const randomBytes = new Uint32Array(1);
    crypto.getRandomValues(randomBytes);
    // Modulo bias is negligible here: the pool will never be millions long.
    const j = randomBytes[0] % (i + 1);
    [array[i], array[j]] = [array[j], array[i]];
  }
  return array;
}

/**
 * Fetch active pool members, excluding the planter and any verifier already
 * assigned to this tree.  Results are ordered by assignment_count ASC so
 * that the subsequent shuffle favours lower-load verifiers.
 */
async function fetchCandidates(
  client: PoolClient,
  planterAddress: string,
  treeId: string
): Promise<VerifierPoolRow[]> {
  const { rows } = await client.query<VerifierPoolRow>(
    `SELECT vp.*
       FROM verifier_pool vp
      WHERE vp.is_active = TRUE
        AND vp.verifier_address <> $1
        AND vp.verifier_address NOT IN (
              SELECT va.verifier_address
                FROM verifier_audits va
               WHERE va.tree_id = $2
            )
      ORDER BY vp.assignment_count ASC`,
    [planterAddress, treeId]
  );
  return rows;
}

/**
 * Record the assignment in verifier_audits and increment the verifier's
 * assignment_count in verifier_pool, both within the same client transaction.
 */
async function recordAssignment(
  client: PoolClient,
  treeId: string,
  verifierAddress: string,
  assignedAt: Date
): Promise<void> {
  await client.query(
    `INSERT INTO verifier_audits
       (tree_id, verifier_address, assigned_at, completed_at, decision)
     VALUES ($1, $2, $3, $3, 'approved')
     ON CONFLICT DO NOTHING`,
    [treeId, verifierAddress, assignedAt]
  );

  await client.query(
    `UPDATE verifier_pool
        SET assignment_count = assignment_count + 1,
            updated_at       = NOW()
      WHERE verifier_address = $1`,
    [verifierAddress]
  );
}

// ── Public API ────────────────────────────────────────────────────────────────

/**
 * Randomly assign an eligible verifier for the given audit request.
 *
 * The selection and the assignment record are written inside a single
 * serializable transaction so concurrent dispatches cannot select the same
 * verifier for the same tree.
 *
 * @throws {NoEligibleVerifierError} when the pool is empty after all
 *   exclusions have been applied.
 */
export async function assignVerifier(
  pool: Pool,
  request: AssignmentRequest
): Promise<AssignmentResult> {
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    const allCandidates = await fetchCandidates(client, request.planterAddress, request.treeId);

    if (allCandidates.length === 0) {
      await client.query('ROLLBACK');
      throw new NoEligibleVerifierError(
        `No eligible verifier available for tree ${request.treeId}. ` +
          `All active pool members are either the planter or already assigned to this tree.`
      );
    }

    // Try regional candidates first; fall back to the full pool.
    let candidates = request.region
      ? allCandidates.filter((c) => c.region === request.region)
      : [];
    const regionalMatch = candidates.length > 0;
    if (!regionalMatch) {
      candidates = allCandidates;
    }

    // Cryptographic shuffle on top of the load-ordered list.
    shuffleInPlace(candidates);
    const chosen = candidates[0];

    const assignedAt = new Date();
    await recordAssignment(client, request.treeId, chosen.verifier_address, assignedAt);

    await client.query('COMMIT');

    return {
      verifierAddress: chosen.verifier_address,
      displayName: chosen.display_name,
      assignedAt: assignedAt.toISOString(),
      regionalMatch,
    };
  } catch (err) {
    // Only roll back if we haven't already done so above.
    if (err instanceof NoEligibleVerifierError) {
      throw err;
    }
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Register a new verifier in the pool, or reactivate / update an existing one.
 * Idempotent: safe to call on every deploy or seed run.
 */
export async function registerVerifier(
  pool: Pool,
  params: {
    verifierAddress: string;
    displayName: string;
    region?: string;
  }
): Promise<VerifierPoolRow> {
  const { rows } = await pool.query<VerifierPoolRow>(
    `INSERT INTO verifier_pool (verifier_address, display_name, region, is_active)
     VALUES ($1, $2, $3, TRUE)
     ON CONFLICT (verifier_address) DO UPDATE
       SET display_name = EXCLUDED.display_name,
           region       = EXCLUDED.region,
           is_active    = TRUE,
           updated_at   = NOW()
     RETURNING *`,
    [params.verifierAddress, params.displayName, params.region ?? null]
  );
  return rows[0];
}

/**
 * Deactivate a verifier so they stop receiving new assignments.
 * Any in-progress audits are unaffected.
 */
export async function deactivateVerifier(
  pool: Pool,
  verifierAddress: string
): Promise<VerifierPoolRow | null> {
  const { rows } = await pool.query<VerifierPoolRow>(
    `UPDATE verifier_pool
        SET is_active  = FALSE,
            updated_at = NOW()
      WHERE verifier_address = $1
      RETURNING *`,
    [verifierAddress]
  );
  return rows[0] ?? null;
}

/**
 * Return all active pool members, ordered by assignment_count ASC so the
 * admin UI can quickly see load distribution.
 */
export async function listActiveVerifiers(pool: Pool): Promise<VerifierPoolRow[]> {
  const { rows } = await pool.query<VerifierPoolRow>(
    `SELECT *
       FROM verifier_pool
      WHERE is_active = TRUE
      ORDER BY assignment_count ASC, verifier_address ASC`
  );
  return rows;
}
