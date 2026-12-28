import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  contractCtor: vi.fn(),
  call: vi.fn(),
  serverCtor: vi.fn(),
  getAccount: vi.fn(),
  simulateTransaction: vi.fn(),
  assembleTransaction: vi.fn(),
  sendTransaction: vi.fn(),
  getTransaction: vi.fn(),
  sign: vi.fn(),
  fromSecret: vi.fn(),
  scValToNative: vi.fn(),
}));

vi.mock('@stellar/stellar-sdk', () => ({
  Networks: {
    TESTNET: 'Test SDF Network ; September 2015',
    PUBLIC: 'Public Global Stellar Network ; September 2015',
  },
  Address: class {
    constructor(public key: string) {}
    toScVal() {
      return { type: 'address', value: this.key };
    }
  },
  Contract: class {
    constructor(public id: string) {
      mocks.contractCtor(id);
    }
    call(method: string, ...args: unknown[]) {
      mocks.call(this.id, method, ...args);
      return { type: 'invoke', method, args };
    }
  },
  Keypair: {
    fromSecret: (secret: string) => {
      mocks.fromSecret(secret);
      return { publicKey: () => 'G' + 'S'.repeat(55) };
    },
  },
  TransactionBuilder: class {
    constructor(
      public account: unknown,
      public options: unknown
    ) {}
    addOperation() {
      return this;
    }
    setTimeout() {
      return this;
    }
    build() {
      return { options: this.options };
    }
  },
  rpc: {
    Server: class {
      constructor(url: string, opts: unknown) {
        mocks.serverCtor(url, opts);
      }
      getAccount(...args: unknown[]) {
        return mocks.getAccount(...args);
      }
      simulateTransaction(...args: unknown[]) {
        return mocks.simulateTransaction(...args);
      }
      sendTransaction(...args: unknown[]) {
        return mocks.sendTransaction(...args);
      }
      getTransaction(...args: unknown[]) {
        return mocks.getTransaction(...args);
      }
    },
    assembleTransaction: (...args: unknown[]) => mocks.assembleTransaction(...args),
    Api: {
      isSimulationError: (result: { error?: string }) => Boolean(result?.error),
      GetTransactionStatus: { SUCCESS: 'SUCCESS', FAILED: 'FAILED' },
    },
  },
  nativeToScVal: (value: unknown, opts?: { type?: string }) => ({
    type: opts?.type ?? 'value',
    value: String(value),
  }),
  xdr: {
    ScVal: {
      scvSymbol: (value: string) => ({ type: 'symbol', value }),
      scvU32: (value: number) => ({ type: 'u32', value }),
      scvBytes: (value: Buffer) => ({ type: 'bytes', value }),
    },
  },
  scValToNative: (...args: unknown[]) => mocks.scValToNative(...args),
}));

import { settleCarbonCredits, settleSponsorPayment } from '../carbon-credits-client';

const SPONSOR = 'G' + 'A'.repeat(55);
const CONTRACT_ID = 'CCARBONCREDITS';

let restoreTimeout: () => void;

beforeEach(() => {
  vi.clearAllMocks();
  process.env.NEXT_PUBLIC_CONTRACT_CARBON_CREDITS = CONTRACT_ID;
  process.env.STELLAR_FEE_PAYER_SECRET = 'SFEEPAYER';
  delete process.env.STELLAR_NETWORK;
  delete process.env.NEXT_PUBLIC_STELLAR_NETWORK;

  mocks.getAccount.mockResolvedValue({ id: 'account' });
  mocks.assembleTransaction.mockImplementation((tx: { options: unknown }) => ({
    build: () => ({ ...tx, sign: mocks.sign }),
  }));
  mocks.sendTransaction.mockResolvedValue({ status: 'PENDING', hash: 'tx-hash-settlement' });
  mocks.getTransaction.mockResolvedValue({ status: 'SUCCESS' });

  const timeoutSpy = vi.spyOn(globalThis, 'setTimeout').mockImplementation(((
    handler: TimerHandler
  ) => {
    if (typeof handler === 'function') handler();
    return 0 as unknown as ReturnType<typeof setTimeout>;
  }) as unknown as typeof setTimeout);
  restoreTimeout = () => timeoutSpy.mockRestore();
});

afterEach(() => {
  restoreTimeout();
  delete process.env.NEXT_PUBLIC_CONTRACT_CARBON_CREDITS;
  delete process.env.STELLAR_FEE_PAYER_SECRET;
});

describe('settleSponsorPayment', () => {
  it('calls settle_sponsor_payment with payment_ref, sponsor, project_id and amount_grams', async () => {
    // First simulation checks get_sponsor_settlement (not found), second
    // simulates the settlement write.
    mocks.simulateTransaction
      .mockResolvedValueOnce({ error: 'HostError: Error(Contract, #30)' })
      .mockResolvedValueOnce({ result: { retval: { type: 'settlement' } } });

    const result = await settleSponsorPayment({
      sponsorPubKey: SPONSOR,
      amountGrams: 2_500_000,
      idempotencyKey: 'pay_ref_001',
      projectId: 'proj1',
      network: 'testnet',
    });

    expect(result).toMatchObject({
      txHash: 'tx-hash-settlement',
      alreadySettled: false,
      paymentRef: 'pay_ref_001',
      projectId: 'proj1',
      amountGrams: 2_500_000,
    });

    expect(mocks.call).toHaveBeenNthCalledWith(1, CONTRACT_ID, 'get_sponsor_settlement', {
      type: 'symbol',
      value: 'pay_ref_001',
    });
    expect(mocks.call).toHaveBeenNthCalledWith(
      2,
      CONTRACT_ID,
      'settle_sponsor_payment',
      { type: 'symbol', value: 'pay_ref_001' },
      { type: 'address', value: SPONSOR },
      { type: 'symbol', value: 'proj1' },
      { type: 'u64', value: '2500000' }
    );
    expect(mocks.sendTransaction).toHaveBeenCalledTimes(1);
    expect(mocks.getTransaction).toHaveBeenCalledWith('tx-hash-settlement');
  });

  it('returns the existing settlement without submitting another transaction', async () => {
    mocks.simulateTransaction.mockResolvedValueOnce({ result: { retval: {} } });
    mocks.scValToNative.mockReturnValueOnce({
      payment_ref: 'pay_ref_002',
      sponsor: SPONSOR,
      project_id: 'proj1',
      grams: 1_000_000n,
      settled_at: 1_700_000_000n,
      ledger: 77,
    });

    const result = await settleSponsorPayment({
      sponsorPubKey: SPONSOR,
      amountGrams: 1_000_000,
      idempotencyKey: 'pay_ref_002',
      projectId: 'proj1',
      network: 'testnet',
    });

    expect(result).toMatchObject({
      txHash: null,
      alreadySettled: true,
      paymentRef: 'pay_ref_002',
      projectId: 'proj1',
      amountGrams: 1_000_000,
    });
    expect(mocks.sendTransaction).not.toHaveBeenCalled();
  });

  it('rejects invalid Symbol inputs and invalid sponsor/amount values', async () => {
    await expect(
      settleSponsorPayment({
        sponsorPubKey: SPONSOR,
        amountGrams: 100,
        idempotencyKey: 'carbon-credits:key:too:long:and:invalid',
        network: 'testnet',
      })
    ).rejects.toThrow(/Soroban Symbol/);

    await expect(
      settleSponsorPayment({
        sponsorPubKey: 'bad',
        amountGrams: 100,
        idempotencyKey: 'pay_1',
        network: 'testnet',
      })
    ).rejects.toThrow(/sponsorPubKey/);

    await expect(
      settleSponsorPayment({
        sponsorPubKey: SPONSOR,
        amountGrams: 0,
        idempotencyKey: 'pay_1',
        network: 'testnet',
      })
    ).rejects.toThrow(/amountGrams/);
    expect(mocks.simulateTransaction).not.toHaveBeenCalled();
  });

  it('propagates non-missing get_sponsor_settlement simulation errors', async () => {
    mocks.simulateTransaction.mockResolvedValueOnce({ error: 'HostError: RPC timeout' });

    await expect(
      settleSponsorPayment({
        sponsorPubKey: SPONSOR,
        amountGrams: 100,
        idempotencyKey: 'pay_1',
        network: 'testnet',
      })
    ).rejects.toThrow('HostError: RPC timeout');
    expect(mocks.sendTransaction).not.toHaveBeenCalled();
  });
});

describe('settleCarbonCredits', () => {
  it('converts the XLM amount to grams and settles on-chain', async () => {
    mocks.simulateTransaction
      .mockResolvedValueOnce({ error: 'HostError: Error(Contract, #30)' })
      .mockResolvedValueOnce({ result: { retval: { type: 'settlement' } } });

    const result = await settleCarbonCredits({
      sponsor: SPONSOR,
      xlmAmount: 20,
      idempotencyKey: 'pi_test123456',
      paymentIntentId: 'pi_test123456',
    });

    expect(result).toMatchObject({
      txHash: 'tx-hash-settlement',
      alreadySettled: false,
      amountGrams: 20_000,
      projectId: 'sponsor_impact',
    });
    expect(mocks.call).toHaveBeenNthCalledWith(
      2,
      CONTRACT_ID,
      'settle_sponsor_payment',
      { type: 'symbol', value: 'pi_test123456' },
      { type: 'address', value: SPONSOR },
      { type: 'symbol', value: 'sponsor_impact' },
      { type: 'u64', value: '20000' }
    );
  });
});
