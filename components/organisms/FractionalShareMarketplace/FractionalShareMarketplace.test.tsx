import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

const walletMock = vi.hoisted(() => ({
  wallet: {
    type: 'freighter' as const,
    publicKey: 'G-WALLET',
    network: 'testnet' as const,
    isConnected: true,
    balance: { xlm: '0', usdc: '0' },
  },
  connect: vi.fn(),
  disconnect: vi.fn(),
  switchNetwork: vi.fn(),
  refreshBalance: vi.fn(),
  signTransaction: vi.fn(async () => 'signed-xdr'),
  isLoading: false,
  error: null,
  loadPersistedConnection: vi.fn(),
}));

const marketplaceMock = vi.hoisted(() => ({
  getFractionalPlots: vi.fn(),
  purchaseMicroShares: vi.fn(),
}));

vi.mock('@/contexts/WalletContext', () => ({ useWalletContext: () => walletMock }));
vi.mock('@/lib/api/marketplace', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api/marketplace')>();
  return {
    ...actual,
    getFractionalPlots: marketplaceMock.getFractionalPlots,
    purchaseMicroShares: marketplaceMock.purchaseMicroShares,
  };
});

import { FractionalShareMarketplace } from './FractionalShareMarketplace';

const PLOT = {
  certificateId: 'cert-amazon-001',
  projectId: 'proj-amazon-001',
  projectName: 'Amazon Rainforest Reforestation',
  projectType: 'Reforestation',
  region: 'South America',
  onChainId: '0',
  totalShares: 100,
  availableShares: 64,
  pricePerShareUsd: 12.5,
  co2PerShare: 0.05,
  contract: 'impact-certificate' as const,
  listedAt: '2024-04-01T00:00:00Z',
};

describe('FractionalShareMarketplace', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    marketplaceMock.getFractionalPlots.mockResolvedValue([PLOT]);
    marketplaceMock.purchaseMicroShares.mockResolvedValue({
      certificateId: PLOT.certificateId,
      buyerId: 'G-WALLET',
      shares: 1,
      pricePerShareUsd: 12.5,
      totalUsd: 12.5,
      txHash: 'tx-hash',
      purchasedAt: '2026-01-01T00:00:00.000Z',
      ownedShares: 1,
    });
  });

  it('renders fractional plots and purchases micro-shares via the connected wallet', async () => {
    render(<FractionalShareMarketplace />);

    expect(await screen.findByText('Amazon Rainforest Reforestation')).toBeInTheDocument();
    expect(screen.getAllByText('$12.50')).toHaveLength(2);
    expect(screen.getByText('64 / 100')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Buy 1 share of Amazon/i }));

    await waitFor(() => {
      expect(marketplaceMock.purchaseMicroShares).toHaveBeenCalledWith(
        expect.objectContaining({
          certificateId: 'cert-amazon-001',
          buyerId: 'G-WALLET',
          shares: 1,
          walletAddress: 'G-WALLET',
          network: 'testnet',
          signTransaction: walletMock.signTransaction,
        }),
      );
    });
    expect(await screen.findByRole('status')).toHaveTextContent('tx-hash');
  });
});
