import { describe, it, expect } from 'vitest';
import { enqueueXdr, dequeueXdr, getQueue, clearQueue } from '@/lib/offlineQueue';

describe('IndexedDB Offline Transaction Queue', () => {
  it('enqueueXdr is a function', () => {
    expect(typeof enqueueXdr).toBe('function');
  });

  it('dequeueXdr is a function', () => {
    expect(typeof dequeueXdr).toBe('function');
  });

  it('getQueue is a function', () => {
    expect(typeof getQueue).toBe('function');
  });

  it('clearQueue is a function', () => {
    expect(typeof clearQueue).toBe('function');
  });
});
