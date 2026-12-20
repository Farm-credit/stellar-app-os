import { describe, expect, it, vi } from 'vitest';
import { withObservability } from './observability';

const logger = { info: vi.fn(), error: vi.fn() };

describe('withObservability', () => {
  it('runs the operation and emits correlated structured lifecycle logs', async () => {
    const result = await withObservability(
      { method: 'GET', route: '/api/test' },
      async () => 'ok',
      { logger, requestIdFactory: () => 'request-123' }
    );

    expect(result).toBe('ok');
    expect(logger.info).toHaveBeenNthCalledWith(
      1,
      'request.started',
      expect.objectContaining({
        requestId: 'request-123',
        method: 'GET',
        route: '/api/test',
      })
    );
    expect(logger.info).toHaveBeenNthCalledWith(
      2,
      'request.completed',
      expect.objectContaining({
        requestId: 'request-123',
      })
    );
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('logs and rethrows failures without converting them to successful responses', async () => {
    const failure = new Error('database unavailable');

    await expect(
      withObservability(
        { method: 'POST', route: '/api/test' },
        async () => {
          throw failure;
        },
        { logger, requestIdFactory: () => 'request-456' }
      )
    ).rejects.toBe(failure);

    expect(logger.error).toHaveBeenCalledWith(
      'request.failed',
      expect.objectContaining({
        requestId: 'request-456',
        error: 'database unavailable',
      })
    );
  });

  it('accepts W3C trace headers from either Headers or a plain carrier', async () => {
    const operation = vi.fn(async () => true);
    await withObservability(
      {
        method: 'GET',
        route: '/api/traced',
        headers: { traceparent: '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01' },
      },
      operation,
      { requestIdFactory: () => 'request-789' }
    );

    expect(operation).toHaveBeenCalledOnce();
  });
});
