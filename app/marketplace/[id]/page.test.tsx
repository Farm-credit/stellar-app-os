import React, { Suspense } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import MarketplaceDetailPage from './page';

const testState = vi.hoisted(() => ({
  wallet: {
    publicKey: 'GBUYER1234567890ABCDEFGHIJKLMNOPQRSTUVWXYZ1234567890ABCDEF',
    isConnected: true,
    type: 'freighter' as const,
    network: 'testnet' as const,
    balance: { xlm: '0', usdc: '10000' },
  } as {
    publicKey: string;
    isConnected: boolean;
    type: 'freighter';
    network: 'testnet' | 'mainnet';
    balance: { xlm: string; usdc: string };
  } | null,
  connect: vi.fn(),
  signTransaction: vi.fn(),
  getMarketplaceListing: vi.fn(),
  purchaseMarketplaceListing: vi.fn(),
  push: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: testState.push }),
}));

vi.mock('@/contexts/WalletContext', () => ({
  useWalletContext: () => ({
    wallet: testState.wallet,
    connect: testState.connect,
    signTransaction: testState.signTransaction,
  }),
}));

vi.mock('@/lib/api/marketplace', () => ({
  getMarketplaceListing: testState.getMarketplaceListing,
}));

vi.mock('@/lib/stellar/transaction', () => ({
  calculateMarketplaceFeeSplit: (totalPrice: number) => ({
    gross: totalPrice,
    protocolFee: totalPrice * 0.01,
    sellerProceeds: totalPrice * 0.99,
  }),
  purchaseMarketplaceListing: testState.purchaseMarketplaceListing,
}));

const LISTING = {
  id: 'listing-001',
  sellerId: 'GSELLER1234567890ABCDEFGHIJKLMNOPQRSTUVWXYZ1234567890ABCDEF',
  sellerName: 'Amazon Conservation Ltd',
  projectId: 'proj-001',
  projectName: 'Amazon Rainforest Reforestation',
  projectType: 'Reforestation',
  quantity: 50.5,
  pricePerTon: 42,
  totalPrice: 2121,
  vintageYear: 2024,
  verificationStatus: 'Verra (VCS)',
  fundingStatus: 'Open',
  listedAt: '2025-01-15T00:00:00Z',
  location: 'Amazon Basin, Brazil',
  isActive: true,
};

async function renderPage() {
  await act(async () => {
    render(
      <Suspense fallback={<div>suspending</div>}>
        <MarketplaceDetailPage params={Promise.resolve({ id: LISTING.id })} />
      </Suspense>
    );
    await Promise.resolve();
  });
}

describe('MarketplaceDetailPage checkout', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    testState.wallet = {
      publicKey: 'GBUYER1234567890ABCDEFGHIJKLMNOPQRSTUVWXYZ1234567890ABCDEF',
      isConnected: true,
      type: 'freighter',
      network: 'testnet',
      balance: { xlm: '0', usdc: '10000' },
    };
    testState.getMarketplaceListing.mockResolvedValue(LISTING);
    testState.purchaseMarketplaceListing.mockResolvedValue({
      txHash: 'f'.repeat(64),
      transactionHash: 'f'.repeat(64),
      status: 'confirmed',
      listingId: LISTING.id,
      quantity: 50.5,
      pricePerTon: 42,
      grossAmount: 2121,
      totalPrice: 2121,
      protocolFee: 21.21,
      sellerProceeds: 2099.79,
      remainingQuantity: 0,
      ledger: 900,
    });
  });

  it('signs with the connected wallet, settles the 1% fee, and shows the receipt', async () => {
    await renderPage();

    await screen.findByText('Amazon Rainforest Reforestation');
    expect(screen.getByText('$21.21')).toBeInTheDocument();
    expect(screen.getByText('$2,099.79')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /purchase 50.5 tons/i }));

    await waitFor(() => expect(testState.purchaseMarketplaceListing).toHaveBeenCalledTimes(1));
    expect(testState.purchaseMarketplaceListing).toHaveBeenCalledWith(
      expect.objectContaining({
        listingId: LISTING.id,
        buyer: testState.wallet?.publicKey,
        quantity: 50.5,
        pricePerTon: 42,
        network: 'testnet',
        signTransaction: testState.signTransaction,
      })
    );

    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('Purchase Confirmed');
    expect(dialog).toHaveTextContent('f'.repeat(64));
    expect(dialog).toHaveTextContent('0.00 tons CO₂');
    expect(dialog).toHaveTextContent('$21.21');
    expect(dialog).toHaveTextContent('$2,099.79');
    expect(screen.getByRole('button', { name: /sold out/i })).toBeDisabled();
  });

  it('connects the wallet when disconnected before checkout', async () => {
    testState.wallet = null;
    testState.connect.mockResolvedValue(undefined);
    await renderPage();

    await screen.findByText('Amazon Rainforest Reforestation');
    fireEvent.click(screen.getByRole('button', { name: /connect wallet to purchase/i }));

    await waitFor(() => expect(testState.connect).toHaveBeenCalledWith('freighter', 'testnet'));
    expect(testState.purchaseMarketplaceListing).not.toHaveBeenCalled();
  });

  it('renders a wallet cancellation error without showing a receipt', async () => {
    testState.purchaseMarketplaceListing.mockRejectedValue(new Error('User rejected the request'));
    await renderPage();

    await screen.findByText('Amazon Rainforest Reforestation');
    fireEvent.click(screen.getByRole('button', { name: /purchase 50.5 tons/i }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Transaction was cancelled in your wallet.'
    );
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});
