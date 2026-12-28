import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  getBonusPoolRpcConfig,
  getFarmerBonusPoolRpcConfig,
} from '../bonus-pool-client';

const ENV_KEYS = [
  'SOROBAN_RPC_URL',
  'STELLAR_RPC_URL',
  'NEXT_PUBLIC_SOROBAN_RPC_URL',
  'STELLAR_NETWORK',
  'STELLAR_NETWORK_PASSPHRASE',
  'BONUS_POOL_CONTRACT_ID',
  'NEXT_PUBLIC_BONUS_POOL_CONTRACT_ID',
  'NEXT_PUBLIC_CONTRACT_BONUS_POOL',
  'FARMER_BONUS_POOL_CONTRACT_ID',
  'NEXT_PUBLIC_FARMER_BONUS_POOL_CONTRACT_ID',
  'NEXT_PUBLIC_CONTRACT_FARMER_BONUS_POOL',
  'BONUS_POOL_SIGNER_SECRET',
  'BONUS_POOL_FARMER_SECRET',
  'STELLAR_FEE_PAYER_SECRET',
];

let originalEnv: Record<string, string | undefined>;

function restoreEnv() {
  for (const key of ENV_KEYS) {
    if (originalEnv[key] === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = originalEnv[key];
    }
  }
}

describe('bonus pool contract configuration', () => {
  beforeEach(() => {
    originalEnv = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
    for (const key of ENV_KEYS) delete process.env[key];
  });

  afterEach(() => {
    restoreEnv();
  });

  it('returns null when RPC or contract IDs are not configured', () => {
    expect(getBonusPoolRpcConfig()).toBeNull();
    expect(getFarmerBonusPoolRpcConfig()).toBeNull();
  });

  it('wires both bonus-pool and farmer-bonus-pool contract IDs', () => {
    process.env.SOROBAN_RPC_URL = 'https://soroban-testnet.stellar.org';
    process.env.BONUS_POOL_CONTRACT_ID = 'CBONUSPOOL';
    process.env.FARMER_BONUS_POOL_CONTRACT_ID = 'CFARMERBONUSPOOL';
    process.env.BONUS_POOL_SIGNER_SECRET = 'farmer-secret';

    expect(getBonusPoolRpcConfig()).toMatchObject({
      rpcUrl: 'https://soroban-testnet.stellar.org',
      contractId: 'CBONUSPOOL',
      signerSecret: 'farmer-secret',
    });

    const farmer = getFarmerBonusPoolRpcConfig();
    expect(farmer).toMatchObject({
      rpcUrl: 'https://soroban-testnet.stellar.org',
      contractId: 'CFARMERBONUSPOOL',
    });
    expect(farmer?.signerSecret).toBeUndefined();
  });

  it('accepts public env aliases for both contracts', () => {
    process.env.NEXT_PUBLIC_SOROBAN_RPC_URL = 'https://rpc.example.test';
    process.env.NEXT_PUBLIC_CONTRACT_BONUS_POOL = 'CPUBLICBONUS';
    process.env.NEXT_PUBLIC_CONTRACT_FARMER_BONUS_POOL = 'CPUBLICFARMER';

    expect(getBonusPoolRpcConfig()?.contractId).toBe('CPUBLICBONUS');
    expect(getFarmerBonusPoolRpcConfig()?.contractId).toBe('CPUBLICFARMER');
  });
});
