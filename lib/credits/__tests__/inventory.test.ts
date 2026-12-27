import { beforeEach, describe, expect, it, vi } from 'vitest';

const dbMocks = vi.hoisted(() => ({
  connect: vi.fn(),
}));

vi.mock('@/lib/db/client', () => ({
  getPool: () => ({ connect: dbMocks.connect }),
}));

import { applyCreditInventoryChange } from '../inventory';

interface MockClient {
  query: ReturnType<typeof vi.fn>;
  release: ReturnType<typeof vi.fn>;
}

function makeClient(query: ReturnType<typeof vi.fn>): MockClient {
  return { query, release: vi.fn() };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('applyCreditInventoryChange', () => {
  it('decrements available supply for a purchase and returns the project snapshot', async () => {
    const query = vi.fn((sql: string) => {
      if (sql.includes('INSERT INTO')) return { rowCount: 1, rows: [{ id: 1 }] };
      if (sql.includes('UPDATE')) {
        return {
          rowCount: 1,
          rows: [
            {
              id: 'proj-001',
              available_supply: '1180.75',
              retired_supply: '0',
              updated_at: new Date('2026-01-01T00:00:00.000Z'),
            },
          ],
        };
      }
      return { rowCount: null, rows: [] };
    });
    const client = makeClient(query);
    dbMocks.connect.mockResolvedValue(client);

    const result = await applyCreditInventoryChange({
      projectId: 'proj-001',
      quantity: 70,
      transactionHash: 'tx-hash-0001',
      type: 'purchase',
    });

    expect(result).toEqual({
      applied: true,
      project: {
        id: 'proj-001',
        availableSupply: 1180.75,
        retiredSupply: 0,
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
    });
    const updateCall = query.mock.calls.find(([sql]) => String(sql).includes('UPDATE'));
    expect(String(updateCall?.[0])).toContain(
      'available_supply = GREATEST(available_supply - $2, 0)'
    );
    expect(updateCall?.[1]).toEqual(['proj-001', 70]);
    expect(query).toHaveBeenCalledWith('COMMIT');
    expect(client.release).toHaveBeenCalledTimes(1);
  });

  it('increments retired supply for a retirement', async () => {
    const query = vi.fn((sql: string) => {
      if (sql.includes('INSERT INTO')) return { rowCount: 1, rows: [{ id: 1 }] };
      if (sql.includes('UPDATE')) {
        return {
          rowCount: 1,
          rows: [
            {
              id: 'proj-001',
              available_supply: '100',
              retired_supply: '25.5',
              updated_at: '2026-01-02T00:00:00.000Z',
            },
          ],
        };
      }
      return { rowCount: null, rows: [] };
    });
    const client = makeClient(query);
    dbMocks.connect.mockResolvedValue(client);

    const result = await applyCreditInventoryChange({
      projectId: 'proj-001',
      quantity: 12.5,
      transactionHash: 'tx-hash-0002',
      type: 'retirement',
    });

    expect(result.project).toEqual({
      id: 'proj-001',
      availableSupply: 100,
      retiredSupply: 25.5,
      updatedAt: '2026-01-02T00:00:00.000Z',
    });
    const updateCall = query.mock.calls.find(([sql]) => String(sql).includes('UPDATE'));
    expect(String(updateCall?.[0])).toContain('retired_supply = retired_supply + $2');
    expect(updateCall?.[1]).toEqual(['proj-001', 12.5]);
  });

  it('is idempotent when the transaction hash was already applied', async () => {
    const query = vi.fn((sql: string) => {
      if (sql.includes('INSERT INTO')) return { rowCount: 0, rows: [] };
      return { rowCount: null, rows: [] };
    });
    const client = makeClient(query);
    dbMocks.connect.mockResolvedValue(client);

    const result = await applyCreditInventoryChange({
      projectId: 'proj-001',
      quantity: 10,
      transactionHash: 'tx-hash-duplicate',
      type: 'purchase',
    });

    expect(result).toEqual({ applied: false, project: null });
    expect(query.mock.calls.some(([sql]) => String(sql).includes('UPDATE'))).toBe(false);
    expect(query).toHaveBeenCalledWith('COMMIT');
    expect(client.release).toHaveBeenCalledTimes(1);
  });

  it('rolls back and reports PROJECT_NOT_FOUND when the project does not exist', async () => {
    const query = vi.fn((sql: string) => {
      if (sql.includes('INSERT INTO')) return { rowCount: 1, rows: [{ id: 1 }] };
      if (sql.includes('UPDATE')) return { rowCount: 0, rows: [] };
      return { rowCount: null, rows: [] };
    });
    const client = makeClient(query);
    dbMocks.connect.mockResolvedValue(client);

    await expect(
      applyCreditInventoryChange({
        projectId: 'missing-project',
        quantity: 10,
        transactionHash: 'tx-hash-0003',
        type: 'purchase',
      })
    ).rejects.toMatchObject({ code: 'PROJECT_NOT_FOUND' });

    expect(query).toHaveBeenCalledWith('ROLLBACK');
    expect(client.release).toHaveBeenCalledTimes(1);
  });

  it('rejects non-positive quantities before acquiring a connection', async () => {
    await expect(
      applyCreditInventoryChange({
        projectId: 'proj-001',
        quantity: 0,
        transactionHash: 'tx-hash-0004',
        type: 'purchase',
      })
    ).rejects.toThrow('Inventory change quantity must be positive');
    expect(dbMocks.connect).not.toHaveBeenCalled();
  });
});
