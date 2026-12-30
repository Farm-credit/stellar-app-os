import { beforeEach, describe, expect, it, vi } from 'vitest';

const { resolve, build } = vi.hoisted(() => ({ resolve: vi.fn(), build: vi.fn() }));
vi.mock('@/lib/planting-partner-profile', () => ({ getPartnerFundingAddress: resolve }));
vi.mock('@/lib/stellar/transaction', () => ({
  MAX_BATCH_TREES: 50,
  buildDonationTransaction: build,
}));
vi.mock('@/lib/config/network', () => ({ networkConfig: { network: 'testnet' } }));
vi.mock('@/lib/cache/redlock', () => ({
  withWalletLock: (_wallet: string, operation: () => unknown) => operation(),
}));
import { POST } from './route';

const body = {
  amount: 1,
  walletPublicKey: 'wallet',
  network: 'testnet',
  idempotencyKey: 'request',
  treeCount: 2,
  partnerSlug: 'test-partner-1',
};
const request = (overrides = {}) =>
  new Request('https://example.test', {
    method: 'POST',
    body: JSON.stringify({ ...body, ...overrides }),
  });

describe('partner sponsorship transaction', () => {
  beforeEach(() => vi.resetAllMocks());
  it('rejects unavailable destinations without creating a general donation', async () => {
    resolve.mockResolvedValue(null);
    expect((await POST(request())).status).toBe(409);
    expect(build).not.toHaveBeenCalled();
  });
  it('uses the server-resolved partner payment destination', async () => {
    resolve.mockResolvedValue('verified-recipient');
    build.mockResolvedValue({ transactionXdr: 'test' });
    expect((await POST(request({ partnerAddress: 'client-recipient' }))).status).toBe(200);
    expect(build).toHaveBeenCalledWith(
      1,
      'wallet',
      'testnet',
      'request',
      2,
      'USDC',
      undefined,
      undefined,
      'verified-recipient'
    );
  });
  it('rejects conflicting region selections and network mismatch', async () => {
    expect((await POST(request({ regionId: 'other' }))).status).toBe(400);
    expect((await POST(request({ network: 'mainnet' }))).status).toBe(400);
    expect(resolve).not.toHaveBeenCalled();
  });
});
