import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  Account,
  Keypair,
  Networks,
  SorobanDataBuilder,
  TransactionBuilder,
  nativeToScVal,
  type rpc,
  type Transaction,
} from '@stellar/stellar-sdk';
import {
  MARKETPLACE_PROTOCOL_FEE_BPS,
  MarketplaceTransactionError,
  buildMarketplaceBuyTransaction,
  extractMarketplacePurchase,
  formatMarketplaceFeeAmounts,
  getMarketplaceContractId,
  getMarketplaceNetworkPassphrase,
  getMarketplaceTreasuryAddress,
  parseAmountToBaseUnits,
  parseListingId,
  quantityToContractAmount,
  quoteMarketplaceFees,
  submitMarketplaceTransaction,
} from './carbon-marketplace';
import {
  __resetMarketplacePurchasesForTests,
  buildMarketplacePurchaseQuote,
  getMarketplacePurchaseStatus,
  submitMarketplacePurchase,
} from '@/lib/marketplace/purchase-service';
import { __resetMarketplaceListingsForTests, getMarketplaceListing } from '@/lib/api/marketplace';

const CONTRACT_ID = 'CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD2KM';
const TREASURY_ID = 'GA5WBQTSUOCBCNI4GNX7RKN75F5RNUR25KJXADQ7VBCKHTKPDVU4R27S';

function makeSimulationSuccess() {
  return {
    _parsed: true,
    id: '1',
    latestLedger: 1,
    events: [],
    transactionData: new SorobanDataBuilder(),
    minResourceFee: '1000',
    result: { auth: [], retval: nativeToScVal(1) },
  };
}

function createFakeRpcServer(options?: {
  simulation?: unknown;
  submissionStatus?: string;
  transactionStatus?: string;
  ledger?: number;
}) {
  const getAccount = vi.fn(async (publicKey: string) => new Account(publicKey, '7'));
  const simulateTransaction = vi.fn(async () => options?.simulation ?? makeSimulationSuccess());
  const sendTransaction = vi.fn(async () => ({
    status: options?.submissionStatus ?? 'PENDING',
    hash: 'a'.repeat(64),
  }));
  const getTransaction = vi.fn(async () => ({
    status: options?.transactionStatus ?? 'SUCCESS',
    ledger: options?.ledger ?? 1234,
    createdAt: 1_700_000_000,
  }));
  const server = {
    getAccount,
    simulateTransaction,
    sendTransaction,
    getTransaction,
  } as unknown as rpc.Server;
  return { server, getAccount, simulateTransaction, sendTransaction, getTransaction };
}

async function buildSignedXdr(params: {
  buyerKeypair: Keypair;
  fakeServer: ReturnType<typeof createFakeRpcServer>;
  quantity?: number;
  listingId?: string;
  idempotencyKey?: string;
}) {
  const built = await buildMarketplaceBuyTransaction({
    listingId: params.listingId ?? '0',
    quantity: params.quantity ?? 2,
    buyerPublicKey: params.buyerKeypair.publicKey(),
    network: 'testnet',
    idempotencyKey: params.idempotencyKey ?? 'idem-1',
    rpcServer: params.fakeServer.server,
  });
  const passphrase = built.networkPassphrase;
  const tx = TransactionBuilder.fromXDR(built.transactionXdr, passphrase) as Transaction;
  tx.sign(params.buyerKeypair);
  return { built, signedXdr: tx.toXDR() };
}

describe('carbon marketplace fee and amount helpers', () => {
  beforeEach(() => {
    process.env.NEXT_PUBLIC_CONTRACT_CARBON_MARKETPLACE = CONTRACT_ID;
    process.env.NEXT_PUBLIC_CARBON_MARKETPLACE_TREASURY = TREASURY_ID;
    __resetMarketplaceListingsForTests();
    __resetMarketplacePurchasesForTests();
  });

  it('mirrors the contract 1% protocol fee split with stroop rounding', () => {
    expect(MARKETPLACE_PROTOCOL_FEE_BPS).toBe(100);
    const quote = quoteMarketplaceFees(200);
    expect(quote.protocolFee).toBe(2);
    expect(quote.sellerProceeds).toBe(198);

    const fractional = quoteMarketplaceFees(10.5);
    expect(fractional.protocolFee).toBe(0.105);
    expect(fractional.sellerProceeds).toBe(10.395);
    expect(formatMarketplaceFeeAmounts(fractional)).toEqual({
      grossAmount: '10.5000000',
      royaltyAmount: '0.0000000',
      protocolFeeAmount: '0.1050000',
      sellerProceedsAmount: '10.3950000',
    });
  });

  it('applies royalty before the protocol fee like compute_fee_split', () => {
    const quote = quoteMarketplaceFees(1000, 500);
    expect(quote.royalty).toBe(50);
    expect(quote.protocolFee).toBe(9.5);
    expect(quote.sellerProceeds).toBe(940.5);
    expect(quote.grossBaseUnits).toBe(10_000_000_000n);
    expect(quote.protocolFeeBaseUnits).toBe(95_000_000n);
  });

  it('normalizes listing ids and quantities into contract units', () => {
    expect(parseListingId('listing-001')).toBe(1n);
    expect(parseListingId(42)).toBe(42n);
    expect(quantityToContractAmount(10)).toBe(10n);
    expect(quantityToContractAmount(1.5)).toBe(15_000_000n);
    expect(parseAmountToBaseUnits('12.3456789')).toBe(123_456_789n);
  });

  it('resolves network configuration from environment variables', () => {
    expect(getMarketplaceContractId('testnet')).toBe(CONTRACT_ID);
    expect(getMarketplaceTreasuryAddress('testnet')).toBe(TREASURY_ID);
    expect(getMarketplaceNetworkPassphrase('testnet')).toBe(Networks.TESTNET);
  });
});

describe('buildMarketplaceBuyTransaction', () => {
  beforeEach(() => {
    process.env.NEXT_PUBLIC_CONTRACT_CARBON_MARKETPLACE = CONTRACT_ID;
    process.env.NEXT_PUBLIC_CARBON_MARKETPLACE_TREASURY = TREASURY_ID;
  });

  it('builds a simulated 3-argument buy(buyer, listing_id, amount) invocation', async () => {
    const buyer = Keypair.random();
    const fake = createFakeRpcServer();
    const { built } = await buildSignedXdr({
      buyerKeypair: buyer,
      fakeServer: fake,
      listingId: '7',
      quantity: 3,
      idempotencyKey: 'order-123',
    });

    expect(fake.getAccount).toHaveBeenCalledWith(buyer.publicKey());
    expect(fake.simulateTransaction).toHaveBeenCalledTimes(1);
    expect(built.contractId).toBe(CONTRACT_ID);
    expect(built.listingId).toBe('7');
    expect(built.amount).toBe('3');
    expect(built.networkPassphrase).toBe(Networks.TESTNET);

    const extracted = extractMarketplacePurchase(built.transactionXdr, 'testnet');
    expect(extracted).toMatchObject({
      buyerPublicKey: buyer.publicKey(),
      listingId: '7',
      amount: '3',
      contractId: CONTRACT_ID,
      idempotencyKey: 'order-123',
    });
  });

  it('maps simulation errors into actionable marketplace codes', async () => {
    const buyer = Keypair.random();
    const fake = createFakeRpcServer({
      simulation: { error: 'HostError: Error(Contract, #104) SelfTrade' },
    });
    await expect(
      buildMarketplaceBuyTransaction({
        listingId: '1',
        quantity: 1,
        buyerPublicKey: buyer.publicKey(),
        network: 'testnet',
        rpcServer: fake.server,
      })
    ).rejects.toMatchObject({
      code: 'SELF_TRADE',
      name: 'MarketplaceTransactionError',
    });
  });

  it('rejects invalid buyer addresses before touching RPC', async () => {
    const fake = createFakeRpcServer();
    await expect(
      buildMarketplaceBuyTransaction({
        listingId: '1',
        quantity: 1,
        buyerPublicKey: 'not-a-stellar-key',
        network: 'testnet',
        rpcServer: fake.server,
      })
    ).rejects.toBeInstanceOf(MarketplaceTransactionError);
    expect(fake.getAccount).not.toHaveBeenCalled();
  });
});

describe('submitMarketplaceTransaction', () => {
  beforeEach(() => {
    process.env.NEXT_PUBLIC_CONTRACT_CARBON_MARKETPLACE = CONTRACT_ID;
  });

  it('submits a signed envelope and polls Soroban RPC until success', async () => {
    const buyer = Keypair.random();
    const buildFake = createFakeRpcServer();
    const submitFake = createFakeRpcServer({ ledger: 4321 });
    const { signedXdr } = await buildSignedXdr({
      buyerKeypair: buyer,
      fakeServer: buildFake,
    });

    const result = await submitMarketplaceTransaction(signedXdr, {
      network: 'testnet',
      rpcServer: submitFake.server,
      timeoutMs: 100,
      pollIntervalMs: 1,
      sleep: vi.fn(async () => undefined),
    });

    expect(submitFake.sendTransaction).toHaveBeenCalledTimes(1);
    expect(submitFake.getTransaction).toHaveBeenCalled();
    expect(result).toMatchObject({
      hash: 'a'.repeat(64),
      status: 'confirmed',
      ledger: 4321,
    });
  });

  it('returns pending without hanging when timeout is zero', async () => {
    const buyer = Keypair.random();
    const buildFake = createFakeRpcServer();
    const submitFake = createFakeRpcServer({ transactionStatus: 'NOT_FOUND' });
    const { signedXdr } = await buildSignedXdr({
      buyerKeypair: buyer,
      fakeServer: buildFake,
    });
    const sleep = vi.fn(async () => undefined);

    const result = await submitMarketplaceTransaction(signedXdr, {
      network: 'testnet',
      rpcServer: submitFake.server,
      timeoutMs: 0,
      pollIntervalMs: 1,
      sleep,
    });

    expect(result.status).toBe('pending');
    expect(sleep).not.toHaveBeenCalled();
  });
});

describe('marketplace purchase service', () => {
  beforeEach(() => {
    process.env.NEXT_PUBLIC_CONTRACT_CARBON_MARKETPLACE = CONTRACT_ID;
    process.env.NEXT_PUBLIC_CARBON_MARKETPLACE_TREASURY = TREASURY_ID;
    __resetMarketplaceListingsForTests();
    __resetMarketplacePurchasesForTests();
  });

  it('quotes a listing purchase with authoritative price and fee split', async () => {
    const buyer = Keypair.random();
    const fake = createFakeRpcServer();
    const quote = await buildMarketplacePurchaseQuote({
      listingId: 'listing-001',
      quantity: 2,
      buyerPublicKey: buyer.publicKey(),
      network: 'testnet',
      idempotencyKey: 'quote-1',
      rpcServer: fake.server,
    });

    expect(quote.listingId).toBe('listing-001');
    expect(quote.onChainListingId).toBe('1');
    expect(quote.pricePerTon).toBe(42);
    expect(quote.totalAmount).toBe(84);
    expect(quote.protocolFee).toBeCloseTo(0.84);
    expect(quote.sellerProceeds).toBeCloseTo(83.16);
    expect(quote.remainingQuantity).toBeCloseTo(48.5);
    expect(quote.treasuryAddress).toBe(TREASURY_ID);
    expect(quote.feeBreakdown).toMatchObject({
      subtotal: 84,
      protocolFee: 0.84,
      protocolFeeRate: 0.01,
      sellerProceeds: 83.16,
      totalAmount: 84,
      paymentAsset: 'USDC',
      treasuryAddress: TREASURY_ID,
    });
    expect(quote.transactionXdr).toBeTruthy();
    expect(quote.networkPassphrase).toBe(Networks.TESTNET);
  });

  it('submits, confirms, updates inventory and replays idempotently', async () => {
    const buyer = Keypair.random();
    const buildFake = createFakeRpcServer();
    const quote = await buildMarketplacePurchaseQuote({
      listingId: 'listing-001',
      quantity: 2,
      buyerPublicKey: buyer.publicKey(),
      network: 'testnet',
      idempotencyKey: 'purchase-1',
      rpcServer: buildFake.server,
    });
    const tx = TransactionBuilder.fromXDR(
      quote.transactionXdr,
      quote.networkPassphrase
    ) as Transaction;
    tx.sign(buyer);
    const signedXdr = tx.toXDR();

    const submitFake = createFakeRpcServer({ ledger: 999 });
    const receipt = await submitMarketplacePurchase({
      signedXdr,
      idempotencyKey: 'purchase-1',
      listingId: 'listing-001',
      quantity: 2,
      network: 'testnet',
      transactionOptions: {
        rpcServer: submitFake.server,
        timeoutMs: 100,
        pollIntervalMs: 1,
        sleep: async () => undefined,
      },
    });

    expect(receipt.status).toBe('confirmed');
    expect(receipt.hash).toBe('a'.repeat(64));
    expect(receipt.transactionHash).toBe(receipt.hash);
    expect(receipt.ledger).toBe(999);
    expect(receipt.remainingQuantity).toBeCloseTo(48.5);
    expect(receipt.protocolFee).toBeCloseTo(0.84);
    expect(receipt.sellerProceeds).toBeCloseTo(83.16);
    expect(receipt.listing?.quantity).toBeCloseTo(48.5);

    const updated = await getMarketplaceListing('listing-001');
    expect(updated?.quantity).toBeCloseTo(48.5);
    expect(updated?.lastPurchaseTxHash).toBe('a'.repeat(64));

    const replay = await submitMarketplacePurchase({
      signedXdr,
      idempotencyKey: 'purchase-1',
      network: 'testnet',
      transactionOptions: { rpcServer: submitFake.server, timeoutMs: 0 },
    });
    expect(replay.hash).toBe(receipt.hash);
    expect(replay.remainingQuantity).toBeCloseTo(48.5);
    expect((await getMarketplaceListing('listing-001'))?.quantity).toBeCloseTo(48.5);
  });

  it('resolves project ids from the credits flow to a marketplace listing', async () => {
    const buyer = Keypair.random();
    const fake = createFakeRpcServer();
    const quote = await buildMarketplacePurchaseQuote({
      projectId: 'proj-001',
      quantity: 1,
      buyerPublicKey: buyer.publicKey(),
      network: 'testnet',
      idempotencyKey: 'project-quote',
      rpcServer: fake.server,
    });
    expect(quote.listingId).toBe('listing-001');
    expect(quote.projectName).toBe('Amazon Rainforest Reforestation');
  });

  it('reconciles a pending transaction through the status lookup', async () => {
    const buyer = Keypair.random();
    const buildFake = createFakeRpcServer();
    const quote = await buildMarketplacePurchaseQuote({
      listingId: 'listing-001',
      quantity: 1,
      buyerPublicKey: buyer.publicKey(),
      network: 'testnet',
      idempotencyKey: 'status-1',
      rpcServer: buildFake.server,
    });
    const tx = TransactionBuilder.fromXDR(
      quote.transactionXdr,
      quote.networkPassphrase
    ) as Transaction;
    tx.sign(buyer);
    const submitFake = createFakeRpcServer({ transactionStatus: 'NOT_FOUND' });
    const pending = await submitMarketplacePurchase({
      signedXdr: tx.toXDR(),
      idempotencyKey: 'status-1',
      network: 'testnet',
      transactionOptions: { rpcServer: submitFake.server, timeoutMs: 0 },
    });
    expect(pending.status).toBe('pending');

    const confirmedFake = createFakeRpcServer({ ledger: 555 });
    const confirmed = await getMarketplacePurchaseStatus({
      hash: pending.hash,
      network: 'testnet',
      rpcServer: confirmedFake.server,
    });
    expect(confirmed.status).toBe('confirmed');
    expect(confirmed.ledger).toBe(555);
    expect(confirmed.remainingQuantity).toBeCloseTo(49.5);
    expect((await getMarketplaceListing('listing-001'))?.quantity).toBeCloseTo(49.5);
  });
});
