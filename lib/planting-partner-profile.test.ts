import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Keypair } from '@stellar/stellar-sdk';

const { query } = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock('@/lib/db/client', () => ({ getPool: () => ({ query }) }));
import { getPartnerFundingAddress, getPlantingPartnerProfile } from './planting-partner-profile';

describe('planting partner profile', () => {
  beforeEach(() => vi.resetAllMocks());

  it('rejects malformed and unknown slugs', async () => {
    expect(await getPlantingPartnerProfile('../bad')).toBeNull();
    expect(query).not.toHaveBeenCalled();
    query.mockResolvedValue({ rows: [] });
    expect(await getPlantingPartnerProfile('unknown')).toBeNull();
  });

  it('uses the organisation records and does not manufacture certifications or funding', async () => {
    query
      .mockResolvedValueOnce({ rows: [{ name: 'Test partner', slug: 'test-partner-1' }] })
      .mockResolvedValueOnce({
        rows: [{ name: 'Test site', region: 'NG', treesPlanted: 5, firstPlantedAt: '2024-01-01' }],
      })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] });
    const profile = await getPlantingPartnerProfile('test-partner-1');
    expect(profile?.treesPlanted).toBe(5);
    expect(profile?.certificationExpiresAt).toBeNull();
    expect(profile?.externalCertifications).toEqual([]);
    expect(profile?.fundingNetworks).toEqual([]);
  });

  it('only resolves a reviewed, enabled destination on the requested network', async () => {
    const address = Keypair.random().publicKey();
    query
      .mockResolvedValueOnce({ rows: [{ name: 'Test partner', slug: 'test-partner-1' }] })
      .mockResolvedValueOnce({ rows: [{ stellar_address: address }] });
    expect(await getPartnerFundingAddress('test-partner-1', 'testnet')).toBe(address);
    expect(query).toHaveBeenLastCalledWith(
      expect.stringContaining('AND enabled AND reviewed_at <= NOW()'),
      ['Test partner', 'testnet']
    );
  });
});
