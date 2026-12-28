import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

const walletMock = vi.hoisted(() => ({
  wallet: {
    type: 'freighter' as const,
    publicKey: 'G-HOLDER',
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
  getFractionalHoldings: vi.fn(),
  recombineFractions: vi.fn(),
}));

vi.mock('@/contexts/WalletContext', () => ({ useWalletContext: () => walletMock }));
vi.mock('@/lib/api/marketplace', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api/marketplace')>();
  return {
    ...actual,
    getFractionalHoldings: marketplaceMock.getFractionalHoldings,
    recombineFractions: marketplaceMock.recombineFractions,
  };
});

import { FractionalPortfolioSection } from './FractionalPortfolioSection';

const FULL_HOLDING = {
  certificateId: 'cert-amazon-001',
  projectId: 'proj-amazon-001',
  projectName: 'Amazon Rainforest Reforestation',
  projectType: 'Reforestation',
  region: 'South America',
  contract: 'impact-certificate' as const,
  shares: 100,
  totalShares: 100,
  ownershipRatio: 1,
  co2Offset: 5,
  valueUsd: 1250,
  pricePerShareUsd: 12.5,
  acquiredAt: '2026-01-01T00:00:00.000Z',
  redeemable: true,
};

const PARTIAL_HOLDING = {
  ...FULL_HOLDING,
  certificateId: 'cert-sahara-002',
  projectName: 'Sahara Solar Farm Expansion',
  contract: 'carbon' as const,
  shares: 10,
  ownershipRatio: 0.1,
  co2Offset: 0.8,
  valueUsd: 150,
  redeemable: false,
};

const PORTFOLIO = {
  holderId: 'G-HOLDER',
  holdings: [FULL_HOLDING, PARTIAL_HOLDING],
  totals: {
    certificates: 2,
    shares: 110,
    co2Offset: 5.8,
    valueUsd: 1400,
    redeemableCertificates: 1,
  },
};

describe('FractionalPortfolioSection', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    marketplaceMock.getFractionalHoldings.mockResolvedValue(PORTFOLIO);
    marketplaceMock.recombineFractions.mockResolvedValue({
      certificateId: 'cert-amazon-001',
      holderId: 'G-HOLDER',
      certificatesRedeemed: 1,
      sharesBurned: 100,
      nftTokenId: 'nft-7',
      txHash: 'redeem-tx-hash',
      redeemedAt: '2026-01-02T00:00:00.000Z',
    });
  });

  it('aggregates fractional holdings, CO2 offset, and redeems full shares', async () => {
    render(<FractionalPortfolioSection />);

    expect(await screen.findByText('Amazon Rainforest Reforestation')).toBeInTheDocument();
    expect(screen.getByText('Sahara Solar Farm Expansion')).toBeInTheDocument();
    expect(screen.getByText('5.800 t')).toBeInTheDocument();
    expect(screen.getByText('$1,400.00')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Recombine & Redeem NFT/i }));

    await waitFor(() => {
      expect(marketplaceMock.recombineFractions).toHaveBeenCalledWith({
        certificateId: 'cert-amazon-001',
        holderId: 'G-HOLDER',
        certificates: 1,
        walletAddress: 'G-HOLDER',
        contract: 'impact-certificate',
        network: 'testnet',
        signTransaction: walletMock.signTransaction,
      });
    });
    expect(await screen.findByRole('status')).toHaveTextContent('nft-7');
  });
});
