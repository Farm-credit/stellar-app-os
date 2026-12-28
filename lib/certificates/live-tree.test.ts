import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/db/client', () => ({ getPool: vi.fn() }));

import {
  fetchHorizonNftMetadata,
  isCertificateEligible,
  mapLiveTreeRow,
  type LiveTreeRow,
} from './live-tree';

const verifiedRow: LiveTreeRow = {
  id: 42,
  tree_ref: 'HRV-2024-0042',
  contract_address: 'CABC123',
  token_id: 7,
  species_slug: 'teak',
  lat: '12.04',
  lng: '8.48',
  region: 'Kano',
  country_code: 'Nigeria',
  status: 'verified',
  escrow_account: 'GABC123',
  funding_tx_hash: 'deadbeef',
  planted_at: new Date('2024-03-12T08:00:00Z'),
  verified_at: new Date('2024-04-01T00:00:00Z'),
  planter_name: 'Amina Planter',
  planter_region: 'Kano',
};

describe('live tree certificate mapping', () => {
  it('maps a verified DB row to certificate tree, planter and NFT metadata', () => {
    const cert = mapLiveTreeRow(verifiedRow);
    expect(cert.tree.treeId).toBe('HRV-2024-0042');
    expect(cert.tree.species).toBe('Teak');
    expect(cert.tree.region).toBe('Kano, Nigeria');
    expect(cert.tree.lat).toBe(12.04);
    expect(cert.tree.nftTokenId).toBe('7');
    expect(cert.planterName).toBe('Amina Planter');
    expect(cert.verifiedAt).toBe('2024-04-01T00:00:00.000Z');
    expect(cert.nft).toMatchObject({ contractAddress: 'CABC123', tokenId: '7' });
  });

  it('only verified/completed trees with verified_at are eligible', () => {
    expect(isCertificateEligible(verifiedRow)).toBe(true);
    expect(isCertificateEligible({ ...verifiedRow, status: 'planted' })).toBe(false);
    expect(isCertificateEligible({ ...verifiedRow, verified_at: null })).toBe(false);
  });

  it('Horizon enrichment is best-effort and never throws', async () => {
    const failing = vi.fn(async () => {
      throw new Error('horizon down');
    }) as never;
    await expect(fetchHorizonNftMetadata('GABC123', failing)).resolves.toBeNull();
    await expect(fetchHorizonNftMetadata(null)).resolves.toBeNull();
    await expect(fetchHorizonNftMetadata('CABC123')).resolves.toBeNull();
  });

  it('parses Horizon account balances', async () => {
    const ok = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        id: 'GABC123',
        sequence: '123',
        balances: [{ asset_type: 'native', balance: '10.0000000' }],
      }),
    })) as never;
    await expect(fetchHorizonNftMetadata('GABC123', ok)).resolves.toEqual({
      accountId: 'GABC123',
      sequence: '123',
      balances: [{ assetType: 'native', assetCode: null, balance: '10.0000000' }],
    });
  });
});
