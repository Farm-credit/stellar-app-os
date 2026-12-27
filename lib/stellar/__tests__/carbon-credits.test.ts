import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  contractCtor: vi.fn(),
  call: vi.fn(),
  serverCtor: vi.fn(),
  getAccount: vi.fn(),
  simulateTransaction: vi.fn(),
  fromSecret: vi.fn(),
  scValToNative: vi.fn(),
}));

vi.mock('@stellar/stellar-sdk', () => ({
  Networks: {
    TESTNET: 'Test SDF Network ; September 2015',
    PUBLIC: 'Public Global Stellar Network ; September 2015',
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
      return { publicKey: () => 'G' + 'F'.repeat(55) };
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
    },
    Api: {
      isSimulationError: (result: { error?: string }) => Boolean(result?.error),
    },
  },
  scValToNative: (...args: unknown[]) => mocks.scValToNative(...args),
}));

import { getCarbonCreditsContractState } from '../carbon-credits';

beforeEach(() => {
  vi.clearAllMocks();
  process.env.NEXT_PUBLIC_CONTRACT_CARBON_CREDITS = 'CCARBON123';
  process.env.STELLAR_FEE_PAYER_SECRET = 'SFEEPAYER';
  delete process.env.NEXT_PUBLIC_SOROBAN_RPC_URL;
  delete process.env.NEXT_PUBLIC_STELLAR_NETWORK;
  mocks.getAccount.mockResolvedValue({ accountId: 'G' + 'F'.repeat(55) });
  mocks.simulateTransaction.mockResolvedValue({ result: { retval: { type: 'map' } } });
});

describe('getCarbonCreditsContractState', () => {
  it('simulates credit_supply and converts grams to metric tonnes', async () => {
    mocks.scValToNative.mockReturnValue({
      issued: 2_500_000_000n,
      retired: 500_000_000n,
      circulating: 2_000_000_000n,
    });

    const state = await getCarbonCreditsContractState('amazon_rainforest', 'testnet');

    expect(mocks.contractCtor).toHaveBeenCalledWith('CCARBON123');
    expect(mocks.call).toHaveBeenCalledWith('CCARBON123', 'credit_supply');
    expect(mocks.serverCtor).toHaveBeenCalledWith('https://soroban-testnet.stellar.org', {
      allowHttp: false,
    });
    expect(state).toEqual({
      totalSupply: 2500,
      availableSupply: 2000,
      retiredSupply: 500,
    });
  });

  it('uses circulating = issued - retired when circulating is omitted', async () => {
    mocks.scValToNative.mockReturnValue({
      issued: 2_000_000n,
      retired: 500_000n,
    });

    const state = await getCarbonCreditsContractState('project_symbol', 'mainnet');

    expect(mocks.serverCtor).toHaveBeenCalledWith('https://soroban-mainnet.stellar.org', {
      allowHttp: false,
    });
    expect(state).toEqual({
      totalSupply: 2,
      availableSupply: 1.5,
      retiredSupply: 0.5,
    });
  });

  it('returns null when the contract has no supply yet', async () => {
    mocks.scValToNative.mockReturnValue({
      issued: 0n,
      retired: 0n,
      circulating: 0n,
    });

    await expect(getCarbonCreditsContractState('project_symbol')).resolves.toBeNull();
  });

  it('rejects invalid contract project symbols without calling the network', async () => {
    await expect(getCarbonCreditsContractState('invalid-symbol', 'testnet')).rejects.toMatchObject({
      code: 'PROJECT_NOT_FOUND',
    });
    expect(mocks.simulateTransaction).not.toHaveBeenCalled();
  });

  it('throws when the Soroban simulation fails', async () => {
    mocks.simulateTransaction.mockResolvedValue({ error: 'host function trapped' });

    await expect(getCarbonCreditsContractState('project_symbol', 'testnet')).rejects.toThrow(
      'host function trapped'
    );
  });

  it('throws when required contract configuration is missing', async () => {
    delete process.env.NEXT_PUBLIC_CONTRACT_CARBON_CREDITS;

    await expect(getCarbonCreditsContractState('project_symbol', 'testnet')).rejects.toThrow(
      'NEXT_PUBLIC_CONTRACT_CARBON_CREDITS is not set'
    );
  });
});
