import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  OfflineTransactionQueue,
  InMemoryTransactionBackend,
  isBadSequenceError,
  parseHorizonError,
} from '../offline-transaction-queue';

function makeQueue() {
  return new OfflineTransactionQueue(new InMemoryTransactionBackend());
}

const baseEnqueue = {
  signedXdr: 'AAAA',
  networkPassphrase: 'Test SDF Network ; September 2015',
  sourcePublicKey: 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF',
  description: 'tree donation',
};

beforeEach(() => {
  vi.restoreAllMocks();
});

describe('isBadSequenceError', () => {
  it('detects tx_bad_seq in an Error message', () => {
    expect(isBadSequenceError(new Error('Transaction failed: tx_bad_seq'))).toBe(true);
  });

  it('detects tx_bad_seq in a string', () => {
    expect(isBadSequenceError('tx_bad_seq')).toBe(true);
  });

  it('returns false for other errors', () => {
    expect(isBadSequenceError(new Error('tx_insufficient_fee'))).toBe(false);
    expect(isBadSequenceError('Network error')).toBe(false);
    expect(isBadSequenceError(undefined)).toBe(false);
  });
});

describe('parseHorizonError', () => {
  it('returns the transaction result code', () => {
    expect(
      parseHorizonError({ extras: { result_codes: { transaction: 'tx_bad_seq' } } })
    ).toContain('tx_bad_seq');
  });

  it('includes operation errors when present', () => {
    const msg = parseHorizonError({
      extras: {
        result_codes: { transaction: 'tx_failed', operations: ['op_underfunded', 'op_success'] },
      },
    });
    expect(msg).toContain('op_underfunded');
    expect(msg).not.toContain('op_success');
  });

  it('falls back to detail/type', () => {
    expect(parseHorizonError({ detail: 'Bad request' })).toBe('Bad request');
    expect(parseHorizonError({ type: 'https://stellar.org/horizon-errors/bad_request' })).toContain(
      'bad_request'
    );
  });

  it('returns a generic message for empty responses', () => {
    expect(parseHorizonError({})).toMatch(/submission failed/i);
  });
});

describe('OfflineTransactionQueue (enqueue / list / cancel)', () => {
  it('enqueues a transaction with pending status', async () => {
    const queue = makeQueue();
    const tx = await queue.enqueue(baseEnqueue);
    expect(tx.status).toBe('pending');
    expect(tx.signedXdr).toBe('AAAA');
    expect(tx.retryCount).toBe(0);
    expect(tx.id).toBeTruthy();
  });

  it('lists queued transactions oldest first', async () => {
    const queue = makeQueue();
    await queue.enqueue({ ...baseEnqueue, id: 'a', description: 'first' });
    await queue.enqueue({ ...baseEnqueue, id: 'b', description: 'second' });
    const list = await queue.list();
    expect(list.map((t) => t.id)).toEqual(['a', 'b']);
  });

  it('cancels (removes) a queued transaction', async () => {
    const queue = makeQueue();
    const tx = await queue.enqueue(baseEnqueue);
    expect(await queue.cancel(tx.id)).toBe(true);
    expect(await queue.list()).toEqual([]);
  });

  it('returns false when cancelling a missing transaction', async () => {
    const queue = makeQueue();
    expect(await queue.cancel('missing')).toBe(false);
  });
});

describe('OfflineTransactionQueue (broadcast)', () => {
  it('broadcasts successfully and stores the hash', async () => {
    const queue = makeQueue();
    const tx = await queue.enqueue(baseEnqueue);

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({ hash: 'abc123' }),
      })
    );

    const updated = await queue.broadcast(tx.id);
    expect(updated.status).toBe('broadcast');
    expect(updated.lastBroadcastHash).toBe('abc123');
  });

  it('marks tx_bad_seq failures as needs_resign (recoverable via re-sign)', async () => {
    const queue = makeQueue();
    const tx = await queue.enqueue(baseEnqueue);

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        json: () =>
          Promise.resolve({
            extras: { result_codes: { transaction: 'tx_bad_seq' } },
          }),
      })
    );

    const updated = await queue.broadcast(tx.id);
    expect(updated.status).toBe('needs_resign');
    expect(updated.error).toContain('tx_bad_seq');
  });

  it('marks other failures as failed and increments retryCount', async () => {
    const queue = makeQueue();
    const tx = await queue.enqueue(baseEnqueue);

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        json: () =>
          Promise.resolve({
            extras: { result_codes: { transaction: 'tx_insufficient_fee' } },
          }),
      })
    );

    const updated = await queue.broadcast(tx.id);
    expect(updated.status).toBe('failed');
    expect(updated.retryCount).toBe(1);
  });

  it('refuses to broadcast a needs_resign transaction', async () => {
    const queue = makeQueue();
    const tx = await queue.enqueue(baseEnqueue);
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        json: () => Promise.resolve({ extras: { result_codes: { transaction: 'tx_bad_seq' } } }),
      })
    );
    await queue.broadcast(tx.id);

    await expect(queue.broadcast(tx.id)).rejects.toThrow(/re-sign/);
  });

  it('throws when broadcasting a missing transaction', async () => {
    const queue = makeQueue();
    await expect(queue.broadcast('missing')).rejects.toThrow(/not found/);
  });
});

describe('OfflineTransactionQueue (retry / re-sign / flush)', () => {
  it('retries a failed transaction', async () => {
    const queue = makeQueue();
    const tx = await queue.enqueue(baseEnqueue);

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        json: () =>
          Promise.resolve({ extras: { result_codes: { transaction: 'tx_insufficient_fee' } } }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve({ hash: 'retry-hash' }),
      });
    vi.stubGlobal('fetch', fetchMock);

    await queue.broadcast(tx.id);
    const retried = await queue.retry(tx.id);
    expect(retried.status).toBe('broadcast');
    expect(retried.lastBroadcastHash).toBe('retry-hash');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('only allows retrying failed transactions', async () => {
    const queue = makeQueue();
    const tx = await queue.enqueue(baseEnqueue);
    await expect(queue.retry(tx.id)).rejects.toThrow(/failed/);
  });

  it('re-signs and broadcasts a needs_resign transaction', async () => {
    const queue = makeQueue();
    const tx = await queue.enqueue(baseEnqueue);

    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce({
          ok: false,
          json: () => Promise.resolve({ extras: { result_codes: { transaction: 'tx_bad_seq' } } }),
        })
        .mockResolvedValueOnce({
          ok: true,
          json: () => Promise.resolve({ hash: 'resigned-hash' }),
        })
    );

    await queue.broadcast(tx.id);
    const result = await queue.resignAndBroadcast(tx.id, 'NEW_XDR');
    expect(result.status).toBe('broadcast');
    expect(result.lastBroadcastHash).toBe('resigned-hash');
  });

  it('flushPending broadcasts all pending and failed transactions', async () => {
    const queue = makeQueue();
    await queue.enqueue({ ...baseEnqueue, id: '1' });
    await queue.enqueue({ ...baseEnqueue, id: '2' });

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({ hash: 'hash' }),
      })
    );

    const final = await queue.flushPending();
    expect(final.every((t) => t.status === 'broadcast')).toBe(true);
  });
});
