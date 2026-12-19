import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Pool, PoolClient } from 'pg';
import {
  assignVerifier,
  deactivateVerifier,
  listActiveVerifiers,
  NoEligibleVerifierError,
  registerVerifier,
  shuffleInPlace,
} from './dispatcher';
import type { VerifierPoolRow } from './dispatcher';

// ── Helpers ───────────────────────────────────────────────────────────────────

function makeRow(overrides: Partial<VerifierPoolRow> = {}): VerifierPoolRow {
  return {
    verifier_address: 'GVERIFIER1',
    display_name: 'Verifier One',
    is_active: true,
    region: null,
    assignment_count: 0,
    created_at: new Date('2026-01-01T00:00:00Z'),
    updated_at: new Date('2026-01-01T00:00:00Z'),
    ...overrides,
  };
}

/**
 * Build a mock Pool whose `connect()` returns a client whose `query` resolves
 * in the order of the provided responses.  `BEGIN` and `COMMIT`/`ROLLBACK`
 * calls are handled transparently.
 */
function makePool(candidateRows: VerifierPoolRow[]): {
  pool: Pool;
  clientQuery: ReturnType<typeof vi.fn>;
} {
  const clientQuery = vi.fn();

  // fetchCandidates result
  clientQuery.mockResolvedValueOnce({ rows: candidateRows });
  // recordAssignment — INSERT into verifier_audits
  clientQuery.mockResolvedValueOnce({ rows: [] });
  // recordAssignment — UPDATE verifier_pool assignment_count
  clientQuery.mockResolvedValueOnce({ rows: [] });

  const client: Partial<PoolClient> = {
    query: clientQuery,
    release: vi.fn(),
  };

  const pool = {
    connect: vi.fn().mockResolvedValue(client),
  } as unknown as Pool;

  return { pool, clientQuery };
}

// ── shuffleInPlace ────────────────────────────────────────────────────────────

describe('shuffleInPlace', () => {
  it('returns the same array reference', () => {
    const arr = [1, 2, 3, 4, 5];
    expect(shuffleInPlace(arr)).toBe(arr);
  });

  it('contains all original elements after shuffle', () => {
    const arr = ['a', 'b', 'c', 'd', 'e'];
    const copy = [...arr];
    shuffleInPlace(arr);
    expect(arr.sort()).toEqual(copy.sort());
  });

  it('handles a single-element array without error', () => {
    const arr = [42];
    expect(shuffleInPlace(arr)).toEqual([42]);
  });

  it('handles an empty array without error', () => {
    expect(shuffleInPlace([])).toEqual([]);
  });

  it('produces different orderings across multiple runs (probabilistic)', () => {
    // With 8 elements there are 40,320 permutations; the chance of getting
    // the same order twice across 10 independent runs is negligible.
    const original = [1, 2, 3, 4, 5, 6, 7, 8];
    const results = new Set<string>();
    for (let i = 0; i < 10; i++) {
      results.add(JSON.stringify(shuffleInPlace([...original])));
    }
    expect(results.size).toBeGreaterThan(1);
  });
});

// ── assignVerifier ────────────────────────────────────────────────────────────

describe('assignVerifier', () => {
  it('returns the verifier address and marks regionalMatch false when no region given', async () => {
    const { pool } = makePool([makeRow({ verifier_address: 'GVERIFIER1' })]);

    const result = await assignVerifier(pool, {
      planterAddress: 'GPLANTER1',
      treeId: 'tree-001',
    });

    expect(result.verifierAddress).toBe('GVERIFIER1');
    expect(result.displayName).toBe('Verifier One');
    expect(result.regionalMatch).toBe(false);
    expect(result.assignedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  it('sets regionalMatch true when a candidate shares the requested region', async () => {
    const { pool } = makePool([
      makeRow({ verifier_address: 'GVERIFIER_REGIONAL', region: 'West Africa' }),
    ]);

    const result = await assignVerifier(pool, {
      planterAddress: 'GPLANTER1',
      treeId: 'tree-002',
      region: 'West Africa',
    });

    expect(result.verifierAddress).toBe('GVERIFIER_REGIONAL');
    expect(result.regionalMatch).toBe(true);
  });

  it('falls back to the full pool when no regional match exists', async () => {
    // Candidate has a different region than the request.
    const { pool } = makePool([
      makeRow({ verifier_address: 'GVERIFIER_OTHER', region: 'East Africa' }),
    ]);

    const result = await assignVerifier(pool, {
      planterAddress: 'GPLANTER1',
      treeId: 'tree-003',
      region: 'West Africa',
    });

    expect(result.verifierAddress).toBe('GVERIFIER_OTHER');
    expect(result.regionalMatch).toBe(false);
  });

  it('throws NoEligibleVerifierError when the candidate pool is empty', async () => {
    const clientQuery = vi.fn().mockResolvedValueOnce({ rows: [] });
    const client: Partial<PoolClient> = { query: clientQuery, release: vi.fn() };
    const pool = { connect: vi.fn().mockResolvedValue(client) } as unknown as Pool;

    await expect(
      assignVerifier(pool, { planterAddress: 'GPLANTER1', treeId: 'tree-empty' })
    ).rejects.toThrow(NoEligibleVerifierError);
  });

  it('issues ROLLBACK and rethrows when a db error occurs mid-transaction', async () => {
    const clientQuery = vi.fn();
    // BEGIN succeeds, fetchCandidates throws
    clientQuery
      .mockResolvedValueOnce({ rows: [] }) // BEGIN (ignored, but query is called)
      .mockRejectedValueOnce(new Error('db connection lost'));

    const client: Partial<PoolClient> = { query: clientQuery, release: vi.fn() };
    const pool = { connect: vi.fn().mockResolvedValue(client) } as unknown as Pool;

    await expect(
      assignVerifier(pool, { planterAddress: 'GPLANTER1', treeId: 'tree-err' })
    ).rejects.toThrow('db connection lost');

    // ROLLBACK must have been called
    const calls = clientQuery.mock.calls.map((c: unknown[]) => c[0]);
    expect(calls).toContain('ROLLBACK');
    expect((client.release as ReturnType<typeof vi.fn>)).toHaveBeenCalled();
  });

  it('never selects the planter as their own verifier (SQL exclusion verified)', async () => {
    const { pool, clientQuery } = makePool([makeRow({ verifier_address: 'GVERIFIER1' })]);

    await assignVerifier(pool, { planterAddress: 'GPLANTER_SELF', treeId: 'tree-self' });

    // The candidates query must exclude the planter address.
    const candidatesCall = clientQuery.mock.calls.find(
      (call: unknown[]) => typeof call[0] === 'string' && (call[0] as string).includes('verifier_pool')
    );
    expect(candidatesCall).toBeDefined();
    expect(candidatesCall![1]).toContain('GPLANTER_SELF');
  });

  it('excludes verifiers already assigned to the same tree (SQL exclusion verified)', async () => {
    const { pool, clientQuery } = makePool([makeRow({ verifier_address: 'GVERIFIER1' })]);

    await assignVerifier(pool, { planterAddress: 'GPLANTER1', treeId: 'tree-dup' });

    const candidatesCall = clientQuery.mock.calls.find(
      (call: unknown[]) => typeof call[0] === 'string' && (call[0] as string).includes('verifier_pool')
    );
    expect(candidatesCall![1]).toContain('tree-dup');
    expect(candidatesCall![0]).toContain('verifier_audits');
  });

  it('increments assignment_count for the chosen verifier', async () => {
    const { pool, clientQuery } = makePool([makeRow({ verifier_address: 'GVERIFIER1' })]);

    await assignVerifier(pool, { planterAddress: 'GPLANTER1', treeId: 'tree-count' });

    const updateCall = clientQuery.mock.calls.find(
      (call: unknown[]) =>
        typeof call[0] === 'string' &&
        (call[0] as string).includes('assignment_count = assignment_count + 1')
    );
    expect(updateCall).toBeDefined();
    expect(updateCall![1]).toContain('GVERIFIER1');
  });

  it('releases the pool client regardless of success or failure', async () => {
    const clientQuery = vi.fn().mockResolvedValue({ rows: [] });
    const releaseMock = vi.fn();
    const client: Partial<PoolClient> = { query: clientQuery, release: releaseMock };
    const pool = { connect: vi.fn().mockResolvedValue(client) } as unknown as Pool;

    // Will throw NoEligibleVerifierError — client.release must still be called.
    await assignVerifier(pool, { planterAddress: 'G1', treeId: 't1' }).catch(() => {});

    expect(releaseMock).toHaveBeenCalledOnce();
  });
});

// ── registerVerifier ──────────────────────────────────────────────────────────

describe('registerVerifier', () => {
  it('upserts the verifier and returns the row', async () => {
    const expected = makeRow({ verifier_address: 'GNEW', display_name: 'New Verifier' });
    const pool = {
      query: vi.fn().mockResolvedValue({ rows: [expected] }),
    } as unknown as Pool;

    const result = await registerVerifier(pool, {
      verifierAddress: 'GNEW',
      displayName: 'New Verifier',
    });

    expect(result).toEqual(expected);
    const sql = (pool.query as ReturnType<typeof vi.fn>).mock.calls[0][0] as string;
    expect(sql).toContain('ON CONFLICT');
    expect(sql).toContain('DO UPDATE');
  });
});

// ── deactivateVerifier ────────────────────────────────────────────────────────

describe('deactivateVerifier', () => {
  it('returns the updated row on success', async () => {
    const updated = makeRow({ verifier_address: 'GDEACT', is_active: false });
    const pool = {
      query: vi.fn().mockResolvedValue({ rows: [updated] }),
    } as unknown as Pool;

    const result = await deactivateVerifier(pool, 'GDEACT');
    expect(result).toEqual(updated);
    expect(result?.is_active).toBe(false);
  });

  it('returns null when the address does not exist in the pool', async () => {
    const pool = {
      query: vi.fn().mockResolvedValue({ rows: [] }),
    } as unknown as Pool;

    const result = await deactivateVerifier(pool, 'GUNKNOWN');
    expect(result).toBeNull();
  });
});

// ── listActiveVerifiers ───────────────────────────────────────────────────────

describe('listActiveVerifiers', () => {
  it('returns active verifiers ordered by assignment_count ASC', async () => {
    const rows = [
      makeRow({ verifier_address: 'GA', assignment_count: 0 }),
      makeRow({ verifier_address: 'GB', assignment_count: 5 }),
    ];
    const pool = {
      query: vi.fn().mockResolvedValue({ rows }),
    } as unknown as Pool;

    const result = await listActiveVerifiers(pool);
    expect(result).toHaveLength(2);
    expect(result[0].assignment_count).toBeLessThanOrEqual(result[1].assignment_count);
    const sql = (pool.query as ReturnType<typeof vi.fn>).mock.calls[0][0] as string;
    expect(sql).toContain('is_active = TRUE');
    expect(sql).toContain('assignment_count ASC');
  });
});
