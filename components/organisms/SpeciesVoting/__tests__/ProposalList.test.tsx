import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import type * as SpeciesVotingModule from '@/lib/stellar/species-voting';
import { ProposalList } from '../ProposalList';

const {
  mockUseWalletContext,
  mockBuildVoteTransaction,
  mockBuildExecuteProposalTransaction,
  mockSubmitTransaction,
} = vi.hoisted(() => ({
  mockUseWalletContext: vi.fn(),
  mockBuildVoteTransaction: vi.fn(),
  mockBuildExecuteProposalTransaction: vi.fn(),
  mockSubmitTransaction: vi.fn(),
}));

vi.mock('@/contexts/WalletContext', () => ({
  useWalletContext: mockUseWalletContext,
}));

vi.mock('@/lib/stellar/species-voting', async (importOriginal) => {
  const actual = await importOriginal<typeof SpeciesVotingModule>();
  return {
    ...actual,
    buildVoteTransaction: mockBuildVoteTransaction,
    buildExecuteProposalTransaction: mockBuildExecuteProposalTransaction,
  };
});

vi.mock('@/lib/stellar/transaction', () => ({
  submitTransaction: mockSubmitTransaction,
}));

const connectedWallet = {
  type: 'freighter' as const,
  publicKey: 'GABCD1234EFGH5678IJKL9012MNOP3456QRST7890UVWX1234YZ56',
  network: 'testnet' as const,
  isConnected: true,
  balance: { xlm: '100', usdc: '50' },
};

const sampleApiProposals = [
  {
    id: 1,
    slug: 'mahogany',
    name: 'Mahogany',
    co2_scaled: '2500',
    maturity_years: 25,
    proposer_address: 'GABCD1234EFGH5678IJKL9012MNOP3456QRST7890UVWX1234YZ56',
    votes_for: '750000',
    votes_against: '50000',
    status: 'active',
    created_at: '2024-01-13T12:00:00.000Z',
    voting_ends_at: '2024-01-20T12:00:00.000Z',
  },
  {
    id: 3,
    slug: 'oak',
    name: 'Oak',
    co2_scaled: '3000',
    maturity_years: 30,
    proposer_address: 'GXYZ9876ABCD5432EFGH1098IJKL7654MNOP3210QRST9876UVWX',
    votes_for: '1200000',
    votes_against: '100000',
    status: 'passed',
    created_at: '2024-01-05T12:00:00.000Z',
    voting_ends_at: '2024-01-12T12:00:00.000Z',
  },
];

describe('ProposalList', () => {
  const mockSignTransaction = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    mockUseWalletContext.mockReturnValue({
      wallet: connectedWallet,
      signTransaction: mockSignTransaction,
    });
    mockBuildVoteTransaction.mockResolvedValue({
      transactionXdr: 'unsigned-vote-xdr',
      networkPassphrase: 'Test SDF Network ; September 2015',
    });
    mockBuildExecuteProposalTransaction.mockResolvedValue({
      transactionXdr: 'unsigned-exec-xdr',
      networkPassphrase: 'Test SDF Network ; September 2015',
    });
    mockSignTransaction.mockResolvedValue('signed-xdr');
    mockSubmitTransaction.mockResolvedValue('horizon-hash-abc');

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({ proposals: sampleApiProposals }),
      })
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('renders loading state initially and then live proposals from API', async () => {
    render(<ProposalList />);

    expect(screen.getByText(/loading proposals/i)).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByText('Mahogany')).toBeInTheDocument();
      expect(screen.getByText('Oak')).toBeInTheDocument();
    });

    expect(screen.getByText(/25\.00 kg/i)).toBeInTheDocument();
    expect(screen.getByText(/750,000 for/i)).toBeInTheDocument();
  });

  it('renders error state when API request fails', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        json: () => Promise.resolve({ error: 'Database unavailable' }),
      })
    );

    render(<ProposalList />);

    await waitFor(() => {
      expect(screen.getByText(/database unavailable/i)).toBeInTheDocument();
    });
    expect(screen.getByRole('button', { name: /retry/i })).toBeInTheDocument();
  });

  it('renders empty state when API returns no proposals', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({ proposals: [] }),
      })
    );

    render(<ProposalList />);

    await waitFor(() => {
      expect(screen.getByText(/no proposals yet/i)).toBeInTheDocument();
    });
  });

  it('submits vote via build -> sign -> submitTransaction -> confirmed', async () => {
    render(<ProposalList />);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /vote for/i })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /vote for/i }));

    await waitFor(() => {
      expect(screen.getByText(/transaction confirmed on horizon/i)).toBeInTheDocument();
    });

    expect(mockBuildVoteTransaction).toHaveBeenCalledWith(
      connectedWallet.publicKey,
      1,
      true,
      'testnet'
    );
    expect(mockSignTransaction).toHaveBeenCalledWith(
      'unsigned-vote-xdr',
      'Test SDF Network ; September 2015'
    );
    expect(mockSubmitTransaction).toHaveBeenCalledWith('signed-xdr', 'testnet');
    expect(screen.getByText(/750,001 for/i)).toBeInTheDocument();
  });

  it('reverts optimistic vote update and shows cancelled message when wallet signing is rejected', async () => {
    let rejectSign!: (err: Error) => void;
    mockSignTransaction.mockImplementationOnce(
      () =>
        new Promise<string>((_resolve, reject) => {
          rejectSign = reject;
        })
    );

    render(<ProposalList />);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /vote for/i })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /vote for/i }));

    // Optimistic update reflected immediately while signing
    await waitFor(() => {
      expect(screen.getByText(/750,001 for/i)).toBeInTheDocument();
    });

    rejectSign(new Error('User rejected transaction'));

    await waitFor(() => {
      expect(
        screen.getByText(/transaction cancelled\. your vote was not submitted\./i)
      ).toBeInTheDocument();
    });

    // Reverted back to original count
    expect(screen.getByText(/750,000 for/i)).toBeInTheDocument();
    expect(mockSubmitTransaction).not.toHaveBeenCalled();
  });

  it('reverts optimistic vote update and surfaces error when Horizon submission fails', async () => {
    mockSubmitTransaction.mockRejectedValueOnce(new Error('Transaction failed: tx_failed'));

    render(<ProposalList />);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /vote against/i })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /vote against/i }));

    await waitFor(() => {
      expect(screen.getByText(/transaction failed: tx_failed/i)).toBeInTheDocument();
    });

    // Reverted back to original count
    expect(screen.getByText(/50,000 against/i)).toBeInTheDocument();
  });

  it('executes a passed proposal via build -> sign -> submitTransaction -> confirmed', async () => {
    render(<ProposalList />);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /execute proposal/i })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /execute proposal/i }));

    await waitFor(() => {
      expect(screen.getByText(/transaction confirmed on horizon/i)).toBeInTheDocument();
    });

    expect(mockBuildExecuteProposalTransaction).toHaveBeenCalledWith(
      connectedWallet.publicKey,
      3,
      'testnet'
    );
    expect(mockSubmitTransaction).toHaveBeenCalledWith('signed-xdr', 'testnet');
    expect(screen.getByText(/species has been added to the catalogue/i)).toBeInTheDocument();
  });

  it('shows wallet connection notice when wallet not connected', async () => {
    mockUseWalletContext.mockReturnValue({
      wallet: null,
      signTransaction: mockSignTransaction,
    });

    render(<ProposalList />);

    await waitFor(() => {
      expect(screen.getByText(/connect your wallet to cast votes/i)).toBeInTheDocument();
    });
  });
});
