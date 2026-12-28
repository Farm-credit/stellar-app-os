import { beforeEach, describe, expect, it, vi } from 'vitest';
import type * as StellarSdkModule from '@stellar/stellar-sdk';

const { mockSimulateTransaction, mockScValToNative } = vi.hoisted(() => ({
  mockSimulateTransaction: vi.fn(),
  mockScValToNative: vi.fn(),
}));

vi.mock('@/lib/config/network', () => ({
  networkConfig: {
    network: 'testnet',
    horizonUrl: 'https://horizon-testnet.stellar.org',
    sorobanRpcUrl: 'https://soroban-testnet.stellar.org',
    networkPassphrase: 'Test SDF Network ; September 2015',
  },
}));

vi.mock('@stellar/stellar-sdk', async (importOriginal) => {
  const actual = await importOriginal<typeof StellarSdkModule>();
  return {
    ...actual,
    SorobanRpc: {
      ...actual.SorobanRpc,
      Server: vi.fn().mockImplementation(() => ({
        simulateTransaction: mockSimulateTransaction,
      })),
      Api: {
        isSimulationError: (res: unknown) =>
          typeof res === 'object' && res !== null && 'error' in res,
      },
    },
    scValToNative: mockScValToNative,
  };
});

describe('getProposal (Soroban RPC simulation)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.NEXT_PUBLIC_SPECIES_VOTING_CONTRACT_TESTNET =
      'CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD2KM';
  });

  it('simulates get_proposal via SorobanRpc.Server and maps ProposalRecord with bigints', async () => {
    mockSimulateTransaction.mockResolvedValueOnce({
      result: { retval: {} },
    });
    mockScValToNative.mockReturnValueOnce({
      id: 1n,
      slug: 'mahogany',
      name: 'Mahogany',
      co2_scaled: 2500n,
      maturity_years: 25,
      proposer: 'GABCD1234EFGH5678IJKL9012MNOP3456QRST7890UVWX1234YZ56',
      votes_for: 750000n,
      votes_against: 50000n,
      status: ['Active'],
      created_at: 1700000000n,
      voting_ends_at: 1700604800n,
    });

    const { getProposal, ProposalStatus } = await import('@/lib/stellar/species-voting');
    const proposal = await getProposal(1, 'testnet');

    expect(mockSimulateTransaction).toHaveBeenCalledTimes(1);
    expect(proposal).toEqual({
      id: 1,
      slug: 'mahogany',
      name: 'Mahogany',
      co2_scaled: 2500n,
      maturity_years: 25,
      proposer: 'GABCD1234EFGH5678IJKL9012MNOP3456QRST7890UVWX1234YZ56',
      votes_for: 750000n,
      votes_against: 50000n,
      status: ProposalStatus.Active,
      created_at: 1700000000,
      voting_ends_at: 1700604800,
    });
  });

  it('throws a clear error when Soroban simulation fails', async () => {
    mockSimulateTransaction.mockResolvedValueOnce({
      error: 'HostError: proposal not found',
    });

    const { getProposal } = await import('@/lib/stellar/species-voting');
    await expect(getProposal(999, 'testnet')).rejects.toThrow(
      'Failed to fetch proposal #999: HostError: proposal not found'
    );
  });
});
