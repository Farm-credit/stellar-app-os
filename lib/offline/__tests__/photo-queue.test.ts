import { describe, expect, it, vi } from 'vitest';
import {
  InMemoryPhotoQueueBackend,
  MAX_PHOTO_RETRIES,
  OfflinePhotoQueue,
  retryDelayMs,
} from '../photo-queue';

function makeFile(name = 'sapling.jpg', type = 'image/jpeg') {
  return new File(['photo-bytes'], name, { type });
}

function makeQueue(now = () => 1_000) {
  const backend = new InMemoryPhotoQueueBackend();
  return { backend, queue: new OfflinePhotoQueue(backend, now) };
}

describe('retryDelayMs', () => {
  it('grows exponentially and caps at one minute', () => {
    expect(retryDelayMs(0)).toBe(2_000);
    expect(retryDelayMs(1)).toBe(4_000);
    expect(retryDelayMs(3)).toBe(16_000);
    expect(retryDelayMs(20)).toBe(60_000);
  });
});

describe('OfflinePhotoQueue', () => {
  it('stores a queued photo with pending status and metadata', async () => {
    const { queue } = makeQueue();

    const item = await queue.enqueue(makeFile(), { walletAddress: 'GTEST' });

    expect(item.status).toBe('pending');
    expect(item.retryCount).toBe(0);
    expect(item.size).toBeGreaterThan(0);
    expect(item.metadata).toEqual({ walletAddress: 'GTEST' });

    const stored = await queue.list();
    expect(stored).toHaveLength(1);
    expect(stored[0].id).toBe(item.id);
  });

  it('lists photos oldest first', async () => {
    let now = 100;
    const { queue } = makeQueue(() => now);
    await queue.enqueue(makeFile('first.jpg'));
    now = 200;
    await queue.enqueue(makeFile('second.jpg'));

    const stored = await queue.list();
    expect(stored.map((item) => item.name)).toEqual(['first.jpg', 'second.jpg']);
  });

  it('uploads queued photos and removes them from the queue', async () => {
    const { queue, backend } = makeQueue();
    await queue.enqueue(makeFile());

    const upload = vi.fn().mockResolvedValue({ cid: 'bafy-test' });
    const result = await queue.flush(upload);

    expect(upload).toHaveBeenCalledTimes(1);
    expect(result.uploaded).toHaveLength(1);
    expect(result.failed).toHaveLength(0);
    expect(await backend.getAll()).toEqual([]);
  });

  it('rebuilds a File with the original name and type before uploading', async () => {
    const { queue } = makeQueue();
    await queue.enqueue(makeFile('tree-42.png', 'image/png'));

    const upload = vi.fn().mockResolvedValue({ cid: 'bafy-test' });
    await queue.flush(upload);

    const file = upload.mock.calls[0][0] as File;
    expect(file).toBeInstanceOf(File);
    expect(file.name).toBe('tree-42.png');
    expect(file.type).toBe('image/png');
  });

  it('keeps failed uploads with a retry count and error message', async () => {
    const { queue } = makeQueue();
    const item = await queue.enqueue(makeFile());

    const result = await queue.flush(vi.fn().mockRejectedValue(new Error('network down')));

    expect(result.failed).toHaveLength(1);
    const stored = await queue.list();
    expect(stored).toHaveLength(1);
    expect(stored[0].status).toBe('failed');
    expect(stored[0].retryCount).toBe(1);
    expect(stored[0].lastError).toBe('network down');
    expect(stored[0].id).toBe(item.id);
  });

  it('does not retry before the exponential backoff has elapsed', async () => {
    let now = 10_000;
    const { queue } = makeQueue(() => now);
    await queue.enqueue(makeFile());

    const upload = vi.fn().mockRejectedValue(new Error('network down'));
    await queue.flush(upload);

    // 5s later: the 2s backoff has passed for retry #1, so it is due.
    now += 5_000;
    await queue.flush(upload);
    expect(upload).toHaveBeenCalledTimes(2);

    // 1s after the second attempt: the 4s backoff is still active.
    now += 1_000;
    const blocked = await queue.flush(upload);
    expect(upload).toHaveBeenCalledTimes(2);
    expect(blocked.skipped).toHaveLength(1);
  });

  it('ignores the backoff when a manual retry is requested', async () => {
    const now = 10_000;
    const { queue } = makeQueue(() => now);
    await queue.enqueue(makeFile());

    const upload = vi
      .fn()
      .mockRejectedValueOnce(new Error('network down'))
      .mockResolvedValueOnce({ cid: 'bafy-retry' });

    await queue.flush(upload);
    const result = await queue.flush(upload, { ignoreBackoff: true });

    expect(upload).toHaveBeenCalledTimes(2);
    expect(result.uploaded).toHaveLength(1);
    expect(await queue.list()).toEqual([]);
  });

  it('stops retrying after the maximum number of attempts', async () => {
    const now = 10_000;
    const { queue } = makeQueue(() => now);
    await queue.enqueue(makeFile());

    const upload = vi.fn().mockRejectedValue(new Error('still down'));
    for (let attempt = 0; attempt < MAX_PHOTO_RETRIES; attempt += 1) {
      await queue.flush(upload, { ignoreBackoff: true });
    }

    const afterLimit = await queue.flush(upload, { ignoreBackoff: true });
    expect(upload).toHaveBeenCalledTimes(MAX_PHOTO_RETRIES);
    expect(afterLimit.skipped).toHaveLength(1);
    expect((await queue.list())[0].retryCount).toBe(MAX_PHOTO_RETRIES);
  });

  it('keeps uploading the rest of the queue when one photo fails', async () => {
    const { queue } = makeQueue();
    await queue.enqueue(makeFile('broken.jpg'));
    await queue.enqueue(makeFile('good.jpg'));

    const upload = vi.fn((file: File) => {
      if (file.name === 'broken.jpg') return Promise.reject(new Error('boom'));
      return Promise.resolve({ cid: 'bafy-good' });
    });

    const result = await queue.flush(upload);

    expect(result.uploaded.map((item) => item.name)).toEqual(['good.jpg']);
    expect(result.failed.map((item) => item.name)).toEqual(['broken.jpg']);
    expect((await queue.list()).map((item) => item.name)).toEqual(['broken.jpg']);
  });

  it('removes, resets and clears queued photos', async () => {
    const { queue } = makeQueue();
    const first = await queue.enqueue(makeFile('a.jpg'));
    const second = await queue.enqueue(makeFile('b.jpg'));

    await queue.markFailed(first.id, 'offline');
    await queue.resetForRetry(first.id);
    expect((await queue.list()).find((item) => item.id === first.id)?.status).toBe('pending');

    await queue.remove(second.id);
    expect(await queue.list()).toHaveLength(1);

    await queue.markFailed(first.id, 'offline');
    await queue.clearFailed();
    expect(await queue.list()).toEqual([]);
  });
});
