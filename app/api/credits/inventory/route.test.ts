import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  applyCreditInventoryChange: vi.fn(),
  loggerError: vi.fn(),
}));

vi.mock('@/lib/credits/inventory', () => ({
  applyCreditInventoryChange: mocks.applyCreditInventoryChange,
}));

vi.mock('@/lib/logger', () => ({
  default: {
    error: mocks.loggerError,
    info: vi.fn(),
    warn: vi.fn(),
  },
}));

import { POST } from './route';

function request(body: unknown): Request {
  return new Request('http://localhost/api/credits/inventory', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('POST /api/credits/inventory', () => {
  it('applies a valid purchase inventory change', async () => {
    mocks.applyCreditInventoryChange.mockResolvedValue({
      applied: true,
      project: {
        id: 'proj-001',
        availableSupply: 90,
        retiredSupply: 0,
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
    });

    const response = await POST(
      request({
        projectId: 'proj-001',
        quantity: 10,
        transactionHash: 'tx-hash-12345678',
        type: 'purchase',
      })
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(body).toMatchObject({
      applied: true,
      projectId: 'proj-001',
      type: 'purchase',
      quantity: 10,
      project: { id: 'proj-001', availableSupply: 90 },
    });
    expect(mocks.applyCreditInventoryChange).toHaveBeenCalledWith({
      projectId: 'proj-001',
      quantity: 10,
      transactionHash: 'tx-hash-12345678',
      type: 'purchase',
    });
  });

  it('rejects malformed JSON and invalid payloads', async () => {
    const malformed = await POST(request('{not-json'));
    expect(malformed.status).toBe(400);
    expect((await malformed.json()).error).toBe('Invalid JSON body');

    const invalid = await POST(
      request({
        projectId: '',
        quantity: -1,
        transactionHash: 'short',
        type: 'unknown',
      })
    );
    expect(invalid.status).toBe(400);
    expect((await invalid.json()).error).toBe('Invalid inventory change');
    expect(mocks.applyCreditInventoryChange).not.toHaveBeenCalled();
  });

  it('returns 404 when the project does not exist', async () => {
    mocks.applyCreditInventoryChange.mockRejectedValue(
      Object.assign(new Error('missing'), { code: 'PROJECT_NOT_FOUND' })
    );

    const response = await POST(
      request({
        projectId: 'missing',
        quantity: 5,
        transactionHash: 'tx-hash-12345678',
        type: 'retirement',
      })
    );

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: 'Carbon project not found' });
  });

  it('returns 500 when the database mutation fails unexpectedly', async () => {
    mocks.applyCreditInventoryChange.mockRejectedValue(new Error('connection refused'));

    const response = await POST(
      request({
        projectId: 'proj-001',
        quantity: 1,
        transactionHash: 'tx-hash-12345678',
        type: 'purchase',
      })
    );

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: 'Failed to update credit inventory' });
    expect(mocks.loggerError).toHaveBeenCalled();
  });
});
