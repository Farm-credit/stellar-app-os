import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PaymentMintingStep } from './index';

const HASH = 'b'.repeat(64);
const BUYER = 'GBUYER1234567890ABCDEFGHIJKLMNOPQRSTUVWXYZ1234567890ABCDEF';
const TREASURY = 'GA5WBQTSUOCBCNI4GNX7RKN75F5RNUR25KJXADQ7VBCKHTKPDVU4R27S';
const SELLER = 'GSELLER1234567890ABCDEFGHIJKLMNOPQRSTUVWXYZ1234567890ABCDEF';

const FEE_BREAKDOWN = {
  subtotal: 84,
  protocolFee: 0.84,
  protocolFeeRate: 0.01,
  sellerProceeds: 83.16,
  totalAmount: 84,
  paymentAsset: 'USDC',
  treasuryAddress: TREASURY,
  sellerAddress: SELLER,
};

const WALLET = {
  type: 'freighter' as const,
  publicKey: BUYER,
  network: 'testnet' as const,
  isConnected: true,
  balance: { xlm: '10', usdc: '500' },
};

const SELECTION = {
  projectId: 'proj-001',
  quantity: 2,
  calculatedPrice: 84,
};

function mockFetchSequence(responses: Array<{ ok?: boolean; body: unknown }>) {
  const fetchMock = vi.fn();
  for (const response of responses) {
    fetchMock.mockImplementationOnce(() =>
      Promise.resolve({
        ok: response.ok ?? true,
        json: () => Promise.resolve(response.body),
      })
    );
  }
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

describe('PaymentMintingStep marketplace settlement flow', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('builds, signs, submits, and confirms a purchase with on-chain fee settlement', async () => {
    const fetchMock = mockFetchSequence([
      {
        body: {
          transactionXdr: 'unsigned-xdr',
          networkPassphrase: 'Test SDF Network ; September 2015',
          listingId: 'listing-001',
          projectName: 'Amazon Rainforest Reforestation',
          quantity: 2,
          pricePerTon: 42,
          grossAmount: '84.0000000',
          totalAmount: 84,
          feeAmount: '0.8400000',
          netAmount: '83.1600000',
          protocolFee: 0.84,
          sellerProceeds: 83.16,
          remainingQuantity: 48.5,
          treasuryAddress: TREASURY,
          sellerAddress: SELLER,
          feeBreakdown: FEE_BREAKDOWN,
        },
      },
      {
        body: {
          hash: HASH,
          transactionHash: HASH,
          status: 'confirmed',
          ledger: 321,
          confirmedAt: '2026-01-02T03:04:05.000Z',
          listingId: 'listing-001',
          projectName: 'Amazon Rainforest Reforestation',
          quantity: 2,
          pricePerTon: 42,
          grossAmount: 84,
          protocolFee: 0.84,
          sellerProceeds: 83.16,
          remainingQuantity: 48.5,
          feeBreakdown: FEE_BREAKDOWN,
        },
      },
    ]);
    const signer = vi.fn(() => Promise.resolve('signed-xdr'));
    const onComplete = vi.fn();

    render(
      <PaymentMintingStep
        selection={SELECTION}
        wallet={WALLET}
        listingId="listing-001"
        signer={signer}
        onComplete={onComplete}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Process Payment' }));

    await waitFor(() => expect(onComplete).toHaveBeenCalledTimes(1));
    expect(signer).toHaveBeenCalledWith('unsigned-xdr', 'Test SDF Network ; September 2015');

    const buildCall = fetchMock.mock.calls[0];
    expect(buildCall[0]).toBe('/api/marketplace/purchase');
    const buildBody = JSON.parse(String(buildCall[1]?.body));
    expect(buildBody).toMatchObject({
      listingId: 'listing-001',
      projectId: 'proj-001',
      quantity: 2,
      buyerPublicKey: BUYER,
      network: 'testnet',
      totalAmount: '84.0000000',
    });
    expect(typeof buildBody.idempotencyKey).toBe('string');

    const submitCall = fetchMock.mock.calls[1];
    expect(submitCall[0]).toBe('/api/marketplace/purchase/submit');
    const submitBody = JSON.parse(String(submitCall[1]?.body));
    expect(submitBody).toMatchObject({
      signedXdr: 'signed-xdr',
      listingId: 'listing-001',
      projectId: 'proj-001',
      quantity: 2,
      buyerPublicKey: BUYER,
      network: 'testnet',
      feeAmount: '0.8400000',
      netAmount: '83.1600000',
      treasuryAddress: TREASURY,
      sellerAddress: SELLER,
    });

    expect(onComplete.mock.calls[0][0]).toBe(HASH);
    expect(onComplete.mock.calls[0][1]).toMatchObject({
      transactionHash: HASH,
      ledger: 321,
      network: 'testnet',
      buyerAddress: BUYER,
      projectName: 'Amazon Rainforest Reforestation',
      quantity: 2,
      pricePerTon: 42,
      fees: FEE_BREAKDOWN,
      inventory: {
        listingId: 'listing-001',
        quantityPurchased: 2,
        remainingInventory: 48.5,
        previousInventory: 50.5,
      },
    });

    expect(screen.getByText(`Transaction: ${HASH}`)).toBeInTheDocument();
    expect(screen.getByText('Protocol fee: $0.84 → treasury')).toBeInTheDocument();
    expect(screen.getByText('Seller proceeds: $83.16')).toBeInTheDocument();
    expect(screen.getByText('Remaining inventory: 48.50 tons')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('uses a legacy wallet signTransaction implementation when no signer prop is passed', async () => {
    mockFetchSequence([
      {
        body: {
          transactionXdr: 'unsigned-xdr',
          networkPassphrase: 'Test SDF Network ; September 2015',
          listingId: 'listing-001',
          grossAmount: 84,
          protocolFee: 0.84,
          sellerProceeds: 83.16,
          remainingQuantity: 48.5,
        },
      },
      {
        body: {
          hash: HASH,
          status: 'confirmed',
          remainingQuantity: 48.5,
        },
      },
    ]);
    const legacySigner = vi.fn(() => Promise.resolve('signed-xdr'));
    const walletWithSigner = {
      ...WALLET,
      signTransaction: legacySigner,
    } as unknown as typeof WALLET;

    render(
      <PaymentMintingStep selection={SELECTION} wallet={walletWithSigner} listingId="listing-001" />
    );
    fireEvent.click(screen.getByRole('button', { name: 'Process Payment' }));

    await waitFor(() => expect(legacySigner).toHaveBeenCalled());
    expect(screen.getByText(`Transaction: ${HASH}`)).toBeInTheDocument();
  });

  it('surfaces build errors and allows retry', async () => {
    mockFetchSequence([{ ok: false, body: { error: 'Listing is sold out.' } }]);
    const onError = vi.fn();
    const signer = vi.fn(() => Promise.resolve('signed-xdr'));

    render(
      <PaymentMintingStep
        selection={SELECTION}
        wallet={WALLET}
        listingId="listing-001"
        signer={signer}
        onError={onError}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: 'Process Payment' }));

    await waitFor(() => expect(onError).toHaveBeenCalledWith('Listing is sold out.'));
    expect(screen.getByText('Listing is sold out.')).toBeInTheDocument();
    expect(signer).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Retry Payment' })).toBeEnabled();
  });
});
