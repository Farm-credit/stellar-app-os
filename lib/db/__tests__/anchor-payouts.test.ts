import { describe, expect, it, vi } from 'vitest';
import {
  applyAnchorCallback,
  buildCallbackKey,
  shouldIgnoreStaleUpdate,
  type Queryable,
} from '../anchor-payouts';

const basePayload = {
  id: 'anchor-tx-1',
  status: 'completed' as const,
  rawStatus: 'completed',
  message: 'Settled',
  amountOut: '1000.50',
  externalTransactionId: 'bank-ref-1',
  currency: 'NGN' as const,
  account: 'GFARMER',
};

function fakeDb(handlers: {
  existingRows?: Record<string, unknown>[];
  planterRows?: Record<string, unknown>[];
  insertId?: number | null;
}) {
  const queries: { text: string; params?: unknown[] }[] = [];
  const db = {
    query: vi.fn(async (text: string, params?: unknown[]) => {
      queries.push({ text, params });
      const normalized = text.trim().toUpperCase();
      if (normalized.startsWith('SELECT') && text.includes('FROM planter_payouts')) {
        return { rows: handlers.existingRows ?? [] };
      }
      if (normalized.startsWith('SELECT') && text.includes('FROM planters')) {
        return { rows: handlers.planterRows ?? [] };
      }
      if (normalized.startsWith('UPDATE')) {
        return { rows: [{ id: 7 }], rowCount: 1 };
      }
      if (normalized.startsWith('INSERT')) {
        const id = handlers.insertId === undefined ? 21 : handlers.insertId;
        return { rows: id === null ? [] : [{ id }], rowCount: id === null ? 0 : 1 };
      }
      return { rows: [] };
    }),
  } as unknown as Queryable;
  return { db, queries };
}

describe('shouldIgnoreStaleUpdate', () => {
  it('ignores pending updates once a payout is terminal', () => {
    expect(shouldIgnoreStaleUpdate('settled', 'processing')).toBe(true);
    expect(shouldIgnoreStaleUpdate('failed', 'pending_kyc')).toBe(true);
    expect(shouldIgnoreStaleUpdate('refunded', 'pending_transfer')).toBe(true);
  });

  it('allows updates for in-flight payouts and terminal transitions', () => {
    expect(shouldIgnoreStaleUpdate('processing', 'settled')).toBe(false);
    expect(shouldIgnoreStaleUpdate('processing', 'failed')).toBe(false);
    expect(shouldIgnoreStaleUpdate(null, 'processing')).toBe(false);
  });
});

describe('buildCallbackKey', () => {
  it('is stable for identical callbacks and differs across statuses', () => {
    expect(buildCallbackKey(basePayload)).toBe(buildCallbackKey({ ...basePayload }));
    expect(buildCallbackKey(basePayload)).not.toBe(
      buildCallbackKey({ ...basePayload, rawStatus: 'processing' })
    );
  });
});

describe('applyAnchorCallback', () => {
  const now = new Date('2026-12-17T10:00:00.000Z');

  it('inserts a new planter_payouts row for a new anchor transaction', async () => {
    const { db, queries } = fakeDb({
      existingRows: [],
      planterRows: [{ id: 5, stellar_address: 'GFARMER' }],
      insertId: 21,
    });

    const result = await applyAnchorCallback(basePayload, { db, now });

    expect(result.action).toBe('inserted');
    expect(result.duplicate).toBe(false);
    expect(result.planterPayoutId).toBe(21);
    expect(result.status).toBe('settled');
    const insert = queries.find((q) => q.text.trim().toUpperCase().startsWith('INSERT'));
    expect(insert).toBeDefined();
    expect(insert?.params?.[6]).toBe('anchor-tx-1');
    expect(insert?.params?.[9]).toBe('NGN');
  });

  it('updates an existing row with history appended', async () => {
    const { db, queries } = fakeDb({
      existingRows: [
        {
          id: 7,
          offramp_status: 'processing',
          anchor_status: 'pending_external',
          external_transaction_id: null,
          status_history: [
            {
              callbackKey: 'pending_external||',
              status: 'processing',
              rawStatus: 'pending_external',
              recordedAt: '2026-12-17T09:00:00.000Z',
            },
          ],
          planter_id: 5,
        },
      ],
    });

    const result = await applyAnchorCallback(
      { ...basePayload, currency: 'GHS', amountOut: '2000' },
      { db, now }
    );

    expect(result.action).toBe('updated');
    expect(result.duplicate).toBe(false);
    expect(result.planterPayoutId).toBe(7);
    expect(result.status).toBe('settled');
    const update = queries.find((q) => q.text.trim().toUpperCase().startsWith('UPDATE'));
    expect(update).toBeDefined();
    const history = JSON.parse(String(update?.params?.[10]));
    expect(history).toHaveLength(2);
    expect(history[1].rawStatus).toBe('completed');
    expect(history[1].status).toBe('settled');
  });

  it('is idempotent for duplicate callbacks', async () => {
    const { db, queries } = fakeDb({
      existingRows: [
        {
          id: 7,
          offramp_status: 'settled',
          anchor_status: 'completed',
          external_transaction_id: 'bank-ref-1',
          status_history: [
            {
              callbackKey: buildCallbackKey(basePayload),
              status: 'settled',
              rawStatus: 'completed',
              recordedAt: '2026-12-17T09:00:00.000Z',
            },
          ],
          planter_id: 5,
        },
      ],
    });

    const result = await applyAnchorCallback(basePayload, { db, now });

    expect(result.action).toBe('unchanged');
    expect(result.duplicate).toBe(true);
    expect(result.status).toBe('settled');
    expect(
      queries.some((q) => q.text.trim().toUpperCase().startsWith('UPDATE'))
    ).toBe(false);
  });

  it('does not overwrite a terminal status with a stale pending callback', async () => {
    const { db, queries } = fakeDb({
      existingRows: [
        {
          id: 7,
          offramp_status: 'settled',
          anchor_status: 'completed',
          external_transaction_id: 'bank-ref-1',
          status_history: [],
          planter_id: 5,
        },
      ],
    });

    const result = await applyAnchorCallback(
      { ...basePayload, status: 'pending_external', rawStatus: 'pending_external' },
      { db, now }
    );

    expect(result.action).toBe('unchanged');
    expect(result.duplicate).toBe(true);
    expect(result.status).toBe('settled');
    expect(
      queries.some((q) => q.text.trim().toUpperCase().startsWith('UPDATE'))
    ).toBe(false);
  });

  it('marks failed callbacks with a failure code and no paid_at', async () => {
    const { db, queries } = fakeDb({ existingRows: [], insertId: 33 });
    const result = await applyAnchorCallback(
      {
        ...basePayload,
        status: 'error',
        rawStatus: 'error',
        message: 'Bank account invalid',
      },
      { db, now }
    );

    expect(result.action).toBe('inserted');
    expect(result.status).toBe('failed');
    const insert = queries.find((q) => q.text.trim().toUpperCase().startsWith('INSERT'));
    expect(insert?.params?.[2]).toBeNull();
    expect(insert?.params?.[13]).toBe('error');
  });

  it('treats a lost insert race as duplicate', async () => {
    const { db } = fakeDb({ existingRows: [], insertId: null });
    const result = await applyAnchorCallback(basePayload, { db, now });
    expect(result.action).toBe('unchanged');
    expect(result.duplicate).toBe(true);
  });
});
