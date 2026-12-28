import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MarketplaceTransactionError } from '@/lib/stellar/carbon-marketplace';
import { POST as createPurchaseQuote } from './route';
import { POST as submitPurchase } from './submit/route';
import { GET as getPurchaseStatus } from './status/route';

const service = vi.hoisted(() => ({
  buildQuote: vi.fn(),
  submit: vi.fn(),
  status: vi.fn(),
}));

vi.mock('@/lib/marketplace/purchase-service', () => ({
  normalizeMarketplaceNetwork: (value?: string | null) =>
    value === 'mainnet' ? 'mainnet' : 'testnet',
  buildMarketplacePurchaseQuote: service.buildQuote,
  submitMarketplacePurchase: service.submit,
  getMarketplacePurchaseStatus: service.status,
}));

const QUOTE_RESPONSE = {
  transactionXdr: 'assembled-xdr',
  networkPassphrase: 'Test SDF Network ; September 2015',
  contractId: 'CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD2KM',
  idempotencyKey: 'quote-key',
  network: 'testnet',
  listingId: 'listing-001',
  onChainListingId: '1',
  projectId: 'proj-001',
  projectName: 'Amazon Rainforest Reforestation',
  sellerName: 'Amazon Conservation Ltd',
  sellerAddress: 'GSELLER',
  treasuryAddress: 'GTREASURY',
  quantity: 2,
  pricePerTon: 42,
  grossAmount: '84.0000000',
  totalAmount: 84,
  feeAmount: '0.8400000',
  netAmount: '83.1600000',
  protocolFee: 0.84,
  protocolFeeAmount: '0.8400000',
  sellerProceeds: 83.16,
  sellerProceedsAmount: '83.1600000',
  royaltyAmount: '0.0000000',
  remainingQuantity: 48.5,
  feeBreakdown: {
    subtotal: 84,
    protocolFee: 0.84,
    protocolFeeRate: 0.01,
    sellerProceeds: 83.16,
    totalAmount: 84,
    paymentAsset: 'USDC',
    treasuryAddress: 'GTREASURY',
    sellerAddress: 'GSELLER',
  },
};

function postRequest(path: string, body: unknown) {
  return new Request(`http://localhost${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

describe('POST /api/marketplace/purchase', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('validates and quotes a purchase with server-authoritative fee settlement', async () => {
    service.buildQuote.mockResolvedValue(QUOTE_RESPONSE);

    const response = await createPurchaseQuote(
      postRequest('/api/marketplace/purchase', {
        listingId: 'listing-001',
        projectId: 'proj-001',
        quantity: 2,
        walletPublicKey: 'GBUYER',
        network: 'mainnet',
        idempotencyKey: 'quote-key',
      })
    );

    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(await response.json()).toEqual(QUOTE_RESPONSE);
    expect(service.buildQuote).toHaveBeenCalledWith({
      listingId: 'listing-001',
      projectId: 'proj-001',
      quantity: 2,
      buyerPublicKey: 'GBUYER',
      network: 'mainnet',
      idempotencyKey: 'quote-key',
    });
  });

  it('returns 400 for malformed bodies and missing buyer/listing identifiers', async () => {
    const malformed = await createPurchaseQuote(
      postRequest('/api/marketplace/purchase', '{not-json')
    );
    expect(malformed.status).toBe(400);

    const missingBuyer = await createPurchaseQuote(
      postRequest('/api/marketplace/purchase', {
        listingId: 'listing-001',
        quantity: 1,
      })
    );
    expect(missingBuyer.status).toBe(400);
    expect(await missingBuyer.json()).toMatchObject({ code: 'INVALID_BUYER' });

    const missingListing = await createPurchaseQuote(
      postRequest('/api/marketplace/purchase', {
        quantity: 1,
        buyerPublicKey: 'GBUYER',
      })
    );
    expect(missingListing.status).toBe(400);
    expect(await missingListing.json()).toMatchObject({ code: 'INVALID_LISTING' });
  });

  it('maps domain errors to HTTP status codes', async () => {
    service.buildQuote.mockRejectedValueOnce(
      new MarketplaceTransactionError('Listing is sold out.', 'LISTING_NOT_ACTIVE')
    );
    const conflict = await createPurchaseQuote(
      postRequest('/api/marketplace/purchase', {
        listingId: 'listing-001',
        quantity: 1,
        buyerPublicKey: 'GBUYER',
      })
    );
    expect(conflict.status).toBe(409);
    expect(await conflict.json()).toEqual({
      error: 'Listing is sold out.',
      code: 'LISTING_NOT_ACTIVE',
    });

    service.buildQuote.mockRejectedValueOnce(
      new MarketplaceTransactionError('Contract missing.', 'CONTRACT_NOT_CONFIGURED')
    );
    const unavailable = await createPurchaseQuote(
      postRequest('/api/marketplace/purchase', {
        listingId: 'listing-001',
        quantity: 1,
        buyerPublicKey: 'GBUYER',
      })
    );
    expect(unavailable.status).toBe(503);
    expect(await unavailable.json()).toMatchObject({ code: 'CONTRACT_NOT_CONFIGURED' });
  });
});

describe('POST /api/marketplace/purchase/submit', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('submits a signed envelope and returns the pending receipt', async () => {
    const pending = {
      hash: 'a'.repeat(64),
      transactionHash: 'a'.repeat(64),
      status: 'pending',
    };
    service.submit.mockResolvedValue(pending);

    const response = await submitPurchase(
      postRequest('/api/marketplace/purchase/submit', {
        signedTransactionXdr: 'signed-xdr',
        idempotencyKey: 'quote-key',
        listingId: 'listing-001',
        quantity: 2,
        network: 'testnet',
      })
    );

    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(await response.json()).toEqual(pending);
    expect(service.submit).toHaveBeenCalledWith(
      expect.objectContaining({
        signedXdr: 'signed-xdr',
        idempotencyKey: 'quote-key',
        listingId: 'listing-001',
        quantity: 2,
        network: 'testnet',
        transactionOptions: { timeoutMs: 0, pollIntervalMs: 0 },
      })
    );
  });

  it('requires signed transaction XDR', async () => {
    const response = await submitPurchase(
      postRequest('/api/marketplace/purchase/submit', {
        idempotencyKey: 'quote-key',
      })
    );
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ code: 'SUBMISSION_FAILED' });
    expect(service.submit).not.toHaveBeenCalled();
  });
});

describe('GET /api/marketplace/purchase/status', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('polls by transaction hash alias and network', async () => {
    service.status.mockResolvedValue({
      hash: 'a'.repeat(64),
      transactionHash: 'a'.repeat(64),
      status: 'confirmed',
      ledger: 77,
    });

    const response = await getPurchaseStatus(
      new Request(
        `http://localhost/api/marketplace/purchase/status?txHash=${'a'.repeat(64)}&network=mainnet`
      )
    );

    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(service.status).toHaveBeenCalledWith({
      hash: 'a'.repeat(64),
      network: 'mainnet',
    });
    expect(await response.json()).toMatchObject({ status: 'confirmed', ledger: 77 });
  });

  it('requires a hash query parameter', async () => {
    const response = await getPurchaseStatus(
      new Request('http://localhost/api/marketplace/purchase/status')
    );
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ code: 'SUBMISSION_FAILED' });
    expect(service.status).not.toHaveBeenCalled();
  });
});
