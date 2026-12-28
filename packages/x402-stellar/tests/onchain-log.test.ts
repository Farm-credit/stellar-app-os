import { beforeEach, describe, expect, test, vi } from 'vitest';

const sdkState = vi.hoisted(() => ({
  getTransactionStatuses: [] as Array<{ status: string }>,
  getTransactionCalls: 0,
  sendTransactionResult: {
    status: 'PENDING',
    hash: 'deadbeef',
    errorResult: undefined as unknown,
  },
}));

vi.mock('@stellar/stellar-sdk', () => {
  class FakeServer {
    getAccount() {
      return Promise.resolve({ accountId: 'GFAKEACCOUNT', sequenceNumber: () => '1' });
    }
    prepareTransaction(tx: { sign?: unknown }) {
      return Promise.resolve(tx);
    }
    sendTransaction() {
      return Promise.resolve(sdkState.sendTransactionResult);
    }
    getTransaction() {
      sdkState.getTransactionCalls += 1;
      const next = sdkState.getTransactionStatuses.shift();
      return Promise.resolve(next ?? { status: 'NOT_FOUND' });
    }
  }

  return {
    rpc: { Server: FakeServer },
    Contract: class {
      call() {
        return { type: 'invoke' };
      }
    },
    TransactionBuilder: class {
      constructor() {}
      addOperation() {
        return this;
      }
      setTimeout() {
        return this;
      }
      build() {
        return { sign() {} };
      }
    },
    BASE_FEE: '100',
    Networks: {
      PUBLIC: 'Public Global Stellar Network ; September 2015',
      TESTNET: 'Test SDF Network ; September 2015',
    },
    Keypair: {
      fromSecret: () => ({ publicKey: () => 'GFAKEACCOUNT', sign: () => {} }),
    },
    Address: { fromString: (value: string) => ({ toString: () => value }) },
    nativeToScVal: (value: unknown) => value,
  };
});

const { logPaymentOnChain } = await import('../src/onchain-log');

const baseOpts = {
  contractId: 'CCONTRACT',
  providerId: 1n,
  callerSecret: 'SFAKESECRET',
  network: 'testnet' as const,
};

const payment = { txHash: 'aabbccdd', payer: 'GPAYER', amount: '0.005' };

beforeEach(() => {
  sdkState.getTransactionStatuses = [];
  sdkState.getTransactionCalls = 0;
  sdkState.sendTransactionResult = { status: 'PENDING', hash: 'deadbeef', errorResult: undefined };
});

describe('logPaymentOnChain', () => {
  test('resolves when getTransaction reaches SUCCESS', async () => {
    sdkState.getTransactionStatuses = [
      { status: 'NOT_FOUND' },
      { status: 'NOT_FOUND' },
      { status: 'SUCCESS' },
    ];

    await expect(logPaymentOnChain(baseOpts, payment)).resolves.toBeUndefined();
    expect(sdkState.getTransactionCalls).toBe(3);
  });

  test('throws a clear error when confirmation times out (max attempts)', async () => {
    sdkState.getTransactionStatuses = [
      { status: 'NOT_FOUND' },
      { status: 'NOT_FOUND' },
      { status: 'NOT_FOUND' },
      { status: 'NOT_FOUND' },
    ];

    await expect(
      logPaymentOnChain(
        {
          ...baseOpts,
          maxGetTransactionAttempts: 3,
          pollIntervalMs: 1,
          confirmationTimeoutMs: 60_000,
        },
        payment
      )
    ).rejects.toThrow(/confirmation timed out/i);

    expect(sdkState.getTransactionCalls).toBe(3);
  });

  test('throws when sendTransaction returns ERROR', async () => {
    sdkState.sendTransactionResult = {
      status: 'ERROR',
      hash: 'deadbeef',
      errorResult: { code: 'tx_failed' },
    };

    await expect(logPaymentOnChain(baseOpts, payment)).rejects.toThrow(/sendTransaction failed/i);
  });
});
