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
      return { options: this.options, signed: false };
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
  xdr: {
    ScVal: {
      scvString: (value: string) => ({ type: 'string', value }),
    },
  },
  scValToNative: (...args: unknown[]) => mocks.scValToNative(...args),
}));

import { registerTreeOnSoroban } from './tree-registry';

const input = {
  eventId: 'event-1',
  assetId: 'FC-EVENT1-ABC-12345678',
  species: 'Oak',
  region: 'North gate',
  sponsor: 'G' + 'A'.repeat(55),
  planter: 'G' + 'B'.repeat(55),
  network: 'testnet' as const,
};

let restoreTimeout: () => void;

beforeEach(() => {
  vi.clearAllMocks();
  process.env.TREE_REGISTRY_CONTRACT_TESTNET = 'CTEST123';
  process.env.TREE_REGISTRY_SIGNER_SECRET = 'SSECRET';
  delete process.env.TREE_REGISTRY_CONTRACT_ID;
  delete process.env.STELLAR_FEE_PAYER_SECRET;
  mocks.getAccount.mockResolvedValue({ id: 'account' });
  mocks.simulateTransaction.mockResolvedValue({ result: { retval: { type: 'u64' } } });
  mocks.scValToNative.mockReturnValue(42n);
  mocks.assembleTransaction.mockImplementation((tx: { options: unknown }) => ({
    build: () => ({ ...tx, sign: mocks.sign }),
  }));
  mocks.sendTransaction.mockResolvedValue({ status: 'PENDING', hash: 'tx-hash-123' });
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
  delete process.env.TREE_REGISTRY_CONTRACT_TESTNET;
  delete process.env.TREE_REGISTRY_CONTRACT_MAINNET;
  delete process.env.TREE_REGISTRY_SIGNER_SECRET;
});

describe('registerTreeOnSoroban', () => {
  it('mints a tree through the configured testnet Soroban contract', async () => {
    const result = await registerTreeOnSoroban(input);
    expect(result).toEqual({
      treeRegistryId: 42,
      txHash: 'tx-hash-123',
      network: 'testnet',
    });
    expect(mocks.serverCtor).toHaveBeenCalledWith('https://soroban-testnet.stellar.org', {
      allowHttp: false,
    });
    expect(mocks.fromSecret).toHaveBeenCalledWith('SSECRET');
    expect(mocks.contractCtor).toHaveBeenCalledWith('CTEST123');
    expect(mocks.call).toHaveBeenCalledWith(
      'CTEST123',
      'mint_tree',
      { type: 'address', value: input.sponsor },
      { type: 'string', value: 'Oak' },
      { type: 'string', value: 'North gate' },
      { type: 'address', value: input.planter }
    );
    expect(mocks.sendTransaction).toHaveBeenCalledTimes(1);
    expect(mocks.getTransaction).toHaveBeenCalledWith('tx-hash-123');
    expect(mocks.sign).toHaveBeenCalledTimes(1);
  });

  it('fails clearly when contract or signer configuration is missing', async () => {
    delete process.env.TREE_REGISTRY_CONTRACT_TESTNET;
    await expect(registerTreeOnSoroban(input)).rejects.toThrow(
      'TREE_REGISTRY_CONTRACT_TESTNET environment variable is not set'
    );
    process.env.TREE_REGISTRY_CONTRACT_TESTNET = 'CTEST123';
    delete process.env.TREE_REGISTRY_SIGNER_SECRET;
    await expect(registerTreeOnSoroban(input)).rejects.toThrow(
      'TREE_REGISTRY_SIGNER_SECRET (or STELLAR_FEE_PAYER_SECRET) environment variable is not set'
    );
  });

  it('surfaces simulation, invalid-return, and failed-transaction errors', async () => {
    mocks.simulateTransaction.mockResolvedValueOnce({ error: 'OutsideGrowingSeason' });
    await expect(registerTreeOnSoroban(input)).rejects.toThrow(
      'Tree registry simulation failed: OutsideGrowingSeason'
    );
    mocks.scValToNative.mockReturnValueOnce(-1n);
    await expect(registerTreeOnSoroban(input)).rejects.toThrow(
      'Tree registry returned an invalid tree id'
    );
    mocks.getTransaction.mockResolvedValueOnce({ status: 'FAILED', resultMetaXdr: undefined });
    await expect(registerTreeOnSoroban(input)).rejects.toThrow(
      'Tree registry transaction failed: unknown'
    );
  });

  it('rejects transactions the RPC refuses to submit or rate-limits', async () => {
    mocks.sendTransaction.mockResolvedValueOnce({
      status: 'ERROR',
      hash: 'tx-hash-err',
      errorResult: undefined,
    });
    await expect(registerTreeOnSoroban(input)).rejects.toThrow(
      'Tree registry submission failed: unknown'
    );
    expect(mocks.getTransaction).not.toHaveBeenCalled();

    mocks.sendTransaction.mockResolvedValueOnce({ status: 'TRY_AGAIN_LATER', hash: '' });
    await expect(registerTreeOnSoroban(input)).rejects.toThrow(
      'Tree registry RPC is busy; retry registration shortly'
    );
    expect(mocks.getTransaction).not.toHaveBeenCalled();
  });

  it('uses the mainnet env contract and public passphrase', async () => {
    process.env.TREE_REGISTRY_CONTRACT_MAINNET = 'CMAIN';
    await registerTreeOnSoroban({ ...input, network: 'mainnet' });
    expect(mocks.contractCtor).toHaveBeenCalledWith('CMAIN');
    expect(mocks.serverCtor).toHaveBeenCalledWith('https://soroban-mainnet.stellar.org', {
      allowHttp: false,
    });
    delete process.env.TREE_REGISTRY_CONTRACT_MAINNET;
  });
});
