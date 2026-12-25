// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import {
  getPayoutConfiguration,
  savePayoutConfiguration,
  PAYOUT_AUDIT_ACTION,
} from '@/lib/marketplace/payout-wallets/store';

const owner = 'GOWNER';
const dest = 'GDEST';
const row = {
  owner_wallet: owner,
  mode: 'split',
  destinations: [{ address: dest, percentage: 100 }],
  multisig: null,
  updated_at: new Date('2026-12-25T00:00:00Z'),
};

describe('payout wallet store (#2007)', () => {
  it('reads the configuration for an owner', async () => {
    const query = vi.fn().mockResolvedValue({ rows: [row] });
    const result = await getPayoutConfiguration({ query }, owner);
    expect(query).toHaveBeenCalledWith(expect.stringContaining('FROM seller_payout_configs'), [
      owner,
    ]);
    expect(result).toEqual({
      ownerWallet: owner,
      mode: 'split',
      destinations: row.destinations,
      multisig: null,
      updatedAt: '2026-12-25T00:00:00.000Z',
    });
  });

  it('returns null when no configuration exists', async () => {
    const query = vi.fn().mockResolvedValue({ rows: [] });
    expect(await getPayoutConfiguration({ query }, owner)).toBeNull();
  });

  it('upserts the configuration and writes an audit record in one statement', async () => {
    const query = vi.fn().mockResolvedValue({ rows: [row] });
    const saved = await savePayoutConfiguration(
      { query },
      owner,
      { mode: 'split', destinations: [{ address: dest, percentage: 100 }], multisig: null },
      { ip: '203.0.113.5', userAgent: 'vitest' }
    );
    expect(saved.ownerWallet).toBe(owner);
    const sql = query.mock.calls[0][0] as string;
    const values = query.mock.calls[0][1] as unknown[];
    expect(sql).toContain('INSERT INTO seller_payout_configs');
    expect(sql).toContain('INSERT INTO admin_audit_log');
    expect(values[0]).toBe(owner);
    expect(values[4]).toBe(PAYOUT_AUDIT_ACTION);
    expect(JSON.parse(values[5] as string)).toMatchObject({
      mode: 'split',
      ip: '203.0.113.5',
      userAgent: 'vitest',
    });
  });

  it('throws when the upsert returns no row', async () => {
    const query = vi.fn().mockResolvedValue({ rows: [] });
    await expect(
      savePayoutConfiguration({ query }, owner, {
        mode: 'split',
        destinations: [{ address: dest, percentage: 100 }],
        multisig: null,
      })
    ).rejects.toThrow(/upsert returned no row/);
  });
});
