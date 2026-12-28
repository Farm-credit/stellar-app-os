import { describe, it, expect, beforeEach, vi } from 'vitest';
import { NextRequest } from 'next/server';

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

const mockQuery = vi.fn();

vi.mock('@/lib/db', () => ({
  query: (...args: unknown[]) => mockQuery(...args),
}));

const mockInvokeEscrowFreeze = vi.fn();

vi.mock('@/lib/soroban/escrow', () => ({
  invokeEscrowFreeze: (...args: unknown[]) => mockInvokeEscrowFreeze(...args),
}));

// Import route AFTER mocks are registered
import { POST } from '../route';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const VALID_TREE_ID = 'tree_1234567890abcdef';
const VALID_DISPUTE_ID = 'dispute_abcdef1234567890';
const VALID_TX_HASH = 'a'.repeat(64);

function makeRequest(body: unknown): NextRequest {
  return new NextRequest('http://localhost:3000/api/disputes/open', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

function validPayload(overrides: Record<string, unknown> = {}) {
  return {
    treeId: VALID_TREE_ID,
    reason: 'Tree was damaged during transport',
    evidenceUrls: ['https://example.com/evidence/photo1.jpg'],
    reporterAddress: 'GABCDEFGHIJKLMNOPQRSTUVWXYZ234567ABCDEFGHIJKLMNOPQRSTUV',
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('POST /api/disputes/open', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  // -------------------------------------------------------------------------
  // Validation failures (Zod)
  // -------------------------------------------------------------------------

  describe('Zod validation', () => {
    it('returns 400 when body is not valid JSON', async () => {
      const req = new NextRequest('http://localhost:3000/api/disputes/open', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: 'not-json{{{',
      });

      const res = await POST(req);
      expect(res.status).toBe(400);
      const json = await res.json();
      expect(json.error).toBeDefined();
      expect(mockQuery).not.toHaveBeenCalled();
      expect(mockInvokeEscrowFreeze).not.toHaveBeenCalled();
    });

    it('returns 400 when treeId is missing', async () => {
      const payload = validPayload();
      delete (payload as Record<string, unknown>).treeId;

      const res = await POST(makeRequest(payload));
      expect(res.status).toBe(400);
      const json = await res.json();
      expect(json.error).toBeDefined();
      expect(mockQuery).not.toHaveBeenCalled();
      expect(mockInvokeEscrowFreeze).not.toHaveBeenCalled();
    });

    it('returns 400 when reason is missing', async () => {
      const payload = validPayload();
      delete (payload as Record<string, unknown>).reason;

      const res = await POST(makeRequest(payload));
      expect(res.status).toBe(400);
      const json = await res.json();
      expect(json.error).toBeDefined();
      expect(mockQuery).not.toHaveBeenCalled();
    });

    it('returns 400 when reason is too short', async () => {
      const res = await POST(makeRequest(validPayload({ reason: 'x' })));
      expect(res.status).toBe(400);
      const json = await res.json();
      expect(json.error).toBeDefined();
      expect(mockQuery).not.toHaveBeenCalled();
    });

    it('returns 400 when evidenceUrls contains invalid URLs', async () => {
      const res = await POST(
        makeRequest(validPayload({ evidenceUrls: ['not-a-url'] })),
      );
      expect(res.status).toBe(400);
      const json = await res.json();
      expect(json.error).toBeDefined();
      expect(mockQuery).not.toHaveBeenCalled();
    });

    it('returns 400 when reporterAddress is not a valid Stellar address', async () => {
      const res = await POST(
        makeRequest(validPayload({ reporterAddress: 'invalid-address' })),
      );
      expect(res.status).toBe(400);
      const json = await res.json();
      expect(json.error).toBeDefined();
      expect(mockQuery).not.toHaveBeenCalled();
    });
  });

  // -------------------------------------------------------------------------
  // Happy path: DB persistence + Soroban invocation
  // -------------------------------------------------------------------------

  describe('successful dispute creation', () => {
    it('inserts a row with status=open and returns the Soroban tx hash', async () => {
      // 1st query: check for existing open dispute -> none
      mockQuery.mockResolvedValueOnce({ rows: [] });
      // 2nd query: insert dispute -> returns row
      mockQuery.mockResolvedValueOnce({
        rows: [
          {
            id: VALID_DISPUTE_ID,
            tree_id: VALID_TREE_ID,
            status: 'open',
            reason: 'Tree was damaged during transport',
            evidence_urls: ['https://example.com/evidence/photo1.jpg'],
            reporter_address:
              'GABCDEFGHIJKLMNOPQRSTUVWXYZ234567ABCDEFGHIJKLMNOPQRSTUV',
            transaction_hash: VALID_TX_HASH,
            created_at: new Date('2024-01-01T00:00:00Z').toISOString(),
          },
        ],
      });

      mockInvokeEscrowFreeze.mockResolvedValueOnce({
        transactionHash: VALID_TX_HASH,
        status: 'SUCCESS',
      });

      const res = await POST(makeRequest(validPayload()));
      expect(res.status).toBe(201);

      const json = await res.json();
      expect(json.dispute).toBeDefined();
      expect(json.dispute.status).toBe('open');
      expect(json.dispute.treeId).toBe(VALID_TREE_ID);
      expect(json.transactionHash).toBe(VALID_TX_HASH);

      // Verify Soroban freeze was invoked with the tree id
      expect(mockInvokeEscrowFreeze).toHaveBeenCalledTimes(1);
      expect(mockInvokeEscrowFreeze).toHaveBeenCalledWith(
        expect.objectContaining({ treeId: VALID_TREE_ID }),
      );

      // Verify DB insert was performed with status 'open'
      expect(mockQuery).toHaveBeenCalledTimes(2);
      const insertCall = mockQuery.mock.calls[1];
      expect(insertCall[0]).toMatch(/INSERT INTO disputes/i);
      expect(insertCall[0]).toMatch(/open/i);
      expect(insertCall[1]).toEqual(
        expect.arrayContaining([VALID_TREE_ID, 'open']),
      );
    });

    it('returns constructed XDR when the freeze requires client signing', async () => {
      mockQuery.mockResolvedValueOnce({ rows: [] });
      mockQuery.mockResolvedValueOnce({
        rows: [
          {
            id: VALID_DISPUTE_ID,
            tree_id: VALID_TREE_ID,
            status: 'open',
            reason: 'Tree was damaged during transport',
            evidence_urls: ['https://example.com/evidence/photo1.jpg'],
            reporter_address:
              'GABCDEFGHIJKLMNOPQRSTUVWXYZ234567ABCDEFGHIJKLMNOPQRSTUV',
            transaction_hash: null,
            created_at: new Date('2024-01-01T00:00:00Z').toISOString(),
          },
        ],
      });

      const fakeXdr = 'AAAAAgAAAABmockxdrpayload==';
      mockInvokeEscrowFreeze.mockResolvedValueOnce({
        xdr: fakeXdr,
        requiresSignature: true,
      });

      const res = await POST(makeRequest(validPayload()));
      expect(res.status).toBe(201);

      const json = await res.json();
      expect(json.xdr).toBe(fakeXdr);
      expect(json.requiresSignature).toBe(true);
      expect(json.dispute.status).toBe('open');
    });
  });

  // -------------------------------------------------------------------------
  // Duplicate open dispute handling
  // -------------------------------------------------------------------------

  describe('duplicate open disputes', () => {
    it('returns 409 when an open dispute already exists for the tree', async () => {
      mockQuery.mockResolvedValueOnce({
        rows: [
          {
            id: 'existing-dispute-id',
            tree_id: VALID_TREE_ID,
            status: 'open',
          },
        ],
      });

      const res = await POST(makeRequest(validPayload()));
      expect(res.status).toBe(409);

      const json = await res.json();
      expect(json.error).toMatch(/already exists|duplicate|open dispute/i);

      // Should not invoke Soroban or insert a new row
      expect(mockInvokeEscrowFreeze).not.toHaveBeenCalled();
      expect(mockQuery).toHaveBeenCalledTimes(1);
    });

    it('handles a race-condition unique violation idempotently', async () => {
      // Pre-check finds nothing
      mockQuery.mockResolvedValueOnce({ rows: [] });
      // Insert hits unique constraint violation
      mockQuery.mockRejectedValueOnce(
        Object.assign(new Error('duplicate key value violates unique constraint'), {
          code: '23505',
        }),
      );
      // Follow-up lookup returns the existing dispute
      mockQuery.mockResolvedValueOnce({
        rows: [
          {
            id: 'existing-dispute-id',
            tree_id: VALID_TREE_ID,
            status: 'open',
            transaction_hash: VALID_TX_HASH,
          },
        ],
      });

      mockInvokeEscrowFreeze.mockResolvedValueOnce({
        transactionHash: VALID_TX_HASH,
        status: 'SUCCESS',
      });

      const res = await POST(makeRequest(validPayload()));
      // Either 409 or idempotent 200/201 with existing dispute
      expect([200, 201, 409]).toContain(res.status);

      const json = await res.json();
      if (res.status === 409) {
        expect(json.error).toBeDefined();
      } else {
        expect(json.dispute).toBeDefined();
        expect(json.dispute.status).toBe('open');
      }
    });
  });

  // -------------------------------------------------------------------------
  // Soroban / RPC failure handling
  // -------------------------------------------------------------------------

  describe('Soroban / RPC failures', () => {
    it('returns 502 when the escrow freeze contract call fails', async () => {
      mockQuery.mockResolvedValueOnce({ rows: [] });
      mockInvokeEscrowFreeze.mockRejectedValueOnce(
        new Error('Soroban RPC timeout'),
      );

      const res = await POST(makeRequest(validPayload()));
      expect(res.status).toBe(502);

      const json = await res.json();
      expect(json.error).toBeDefined();
      expect(json.error).toMatch(/soroban|rpc|freeze|failed/i);
    });

    it('returns 502 when the contract returns a failed status', async () => {
      mockQuery.mockResolvedValueOnce({ rows: [] });
      mockInvokeEscrowFreeze.mockResolvedValueOnce({
        status: 'FAILED',
        error: 'Escrow already frozen',
      });

      const res = await POST(makeRequest(validPayload()));
      expect(res.status).toBe(502);

      const json = await res.json();
      expect(json.error).toBeDefined();
    });

    it('does not leave an orphaned open dispute row when Soroban fails', async () => {
      mockQuery.mockResolvedValueOnce({ rows: [] });
      mockInvokeEscrowFreeze.mockRejectedValueOnce(new Error('RPC down'));

      const res = await POST(makeRequest(validPayload()));
      expect(res.status).toBe(502);

      // Ensure no INSERT was executed after the failed contract call
      const insertCalls = mockQuery.mock.calls.filter((call) =>
        /INSERT INTO disputes/i.test(String(call[0])),
      );
      expect(insertCalls).toHaveLength(0);
    });
  });

  // -------------------------------------------------------------------------
  // Database failure handling
  // -------------------------------------------------------------------------

  describe('database failures', () => {
    it('returns 500 when the pre-check query fails', async () => {
      mockQuery.mockRejectedValueOnce(new Error('connection refused'));

      const res = await POST(makeRequest(validPayload()));
      expect(res.status).toBe(500);

      const json = await res.json();
      expect(json.error).toBeDefined();
      expect(mockInvokeEscrowFreeze).not.toHaveBeenCalled();
    });

    it('returns 500 when the insert query fails with a non-unique error', async () => {
      mockQuery.mockResolvedValueOnce({ rows: [] });
      mockInvokeEscrowFreeze.mockResolvedValueOnce({
        transactionHash: VALID_TX_HASH,
        status: 'SUCCESS',
      });
      mockQuery.mockRejectedValueOnce(new Error('disk full'));

      const res = await POST(makeRequest(validPayload()));
      expect(res.status).toBe(500);

      const json = await res.json();
      expect(json.error).toBeDefined();
    });
  });
});