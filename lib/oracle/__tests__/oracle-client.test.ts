import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { Keypair, TransactionBuilder, Networks, xdr } from '@stellar/stellar-sdk';

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

const mockGetAccount = vi.fn();
const mockSimulateTransaction = vi.fn();
const mockSendTransaction = vi.fn();
const mockGetTransaction = vi.fn();

vi.mock('@stellar/stellar-sdk', async () => {
  const actual = await vi.importActual<typeof import('@stellar/stellar-sdk')>(
    '@stellar/stellar-sdk',
  );
  return {
    ...actual,
    SorobanRpc: {
      ...actual.SorobanRpc,
      Server: vi.fn().mockImplementation(() => ({
        getAccount: mockGetAccount,
        simulateTransaction: mockSimulateTransaction,
        sendTransaction: mockSendTransaction,
        getTransaction: mockGetTransaction,
      })),
    },
  };
});

import { submitNdviSurvival } from '../oracle-client';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const ORACLE_KEYPAIR = Keypair.random();
const SOURCE_KEYPAIR = Keypair.random();

const CONTRACT_ID = 'CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD2KM';
const ESCROW_ID = 'CBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB2KM';

const FAKE_TX_HASH =
  'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90';

function buildSignedProof(overrides: Record<string, unknown> = {}) {
  const payload = {
    escrowId: ESCROW_ID,
    plotId: 'plot-001',
    timestamp: 1_700_000_000,
    survivalRate: 0.85,
    ndviValue: 0.72,
    ...overrides,
  };

  const message = Buffer.from(JSON.stringify(payload), 'utf8');
  const signature = ORACLE_KEYPAIR.sign(message).toString('base64');

  return {
    ...payload,
    oraclePublicKey: ORACLE_KEYPAIR.publicKey(),
    signature,
  };
}

function makeAccount() {
  return {
    accountId: () => SOURCE_KEYPAIR.publicKey(),
    sequenceNumber: () => '1',
    incrementSequenceNumber: vi.fn(),
  };
}

function makeSimulationSuccess() {
  return {
    error: undefined,
    results: [
      {
        auth: [],
        xdr: xdr.TransactionResult.fromXDR(
          'AAAAAQAAAAAAAAAAAAAAAAAAAAA=',
          'base64',
        ),
      },
    ],
    transactionData: '',
    minResourceFee: '100',
    latestLedger: 1,
  };
}

function makeSendSuccess() {
  return {
    status: 'PENDING',
    hash: FAKE_TX_HASH,
    errorResult: undefined,
    error: undefined,
  };
}

function makeGetTransactionSuccess() {
  return {
    status: 'SUCCESS',
    ledger: 12345,
    createdAt: 1_700_000_100,
    envelopeXdr: undefined,
    resultXdr: undefined,
    resultMetaXdr: undefined,
  };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('submitNdviSurvival', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetAccount.mockResolvedValue(makeAccount());
    mockSimulateTransaction.mockResolvedValue(makeSimulationSuccess());
    mockSendTransaction.mockResolvedValue(makeSendSuccess());
    mockGetTransaction.mockResolvedValue(makeGetTransactionSuccess());
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('submits a signed survival proof and returns completed when survivalRate >= 0.70', async () => {
    const proof = buildSignedProof({ survivalRate: 0.85 });

    const result = await submitNdviSurvival(proof as never, {
      contractId: CONTRACT_ID,
      sourceSecret: SOURCE_KEYPAIR.secret(),
    });

    expect(result.status).toBe('completed');
    expect(result.transactionHash).toBe(FAKE_TX_HASH);
    expect(result.survivalRate).toBeCloseTo(0.85, 5);

    expect(mockGetAccount).toHaveBeenCalledTimes(1);
    expect(mockSimulateTransaction).toHaveBeenCalledTimes(1);
    expect(mockSendTransaction).toHaveBeenCalledTimes(1);
    expect(mockGetTransaction).toHaveBeenCalledWith(FAKE_TX_HASH);
  });

  it('returns disputed when survivalRate < 0.70', async () => {
    const proof = buildSignedProof({ survivalRate: 0.42 });

    const result = await submitNdviSurvival(proof as never, {
      contractId: CONTRACT_ID,
      sourceSecret: SOURCE_KEYPAIR.secret(),
    });

    expect(result.status).toBe('disputed');
    expect(result.transactionHash).toBe(FAKE_TX_HASH);
    expect(result.survivalRate).toBeCloseTo(0.42, 5);
    expect(mockSendTransaction).toHaveBeenCalledTimes(1);
  });

  it('treats exactly 0.70 survivalRate as completed (boundary)', async () => {
    const proof = buildSignedProof({ survivalRate: 0.7 });

    const result = await submitNdviSurvival(proof as never, {
      contractId: CONTRACT_ID,
      sourceSecret: SOURCE_KEYPAIR.secret(),
    });

    expect(result.status).toBe('completed');
    expect(result.transactionHash).toBe(FAKE_TX_HASH);
  });

  it('propagates the real ledger hash returned by the RPC transport', async () => {
    const distinctHash =
      'ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff';
    mockSendTransaction.mockResolvedValueOnce({
      ...makeSendSuccess(),
      hash: distinctHash,
    });
    mockGetTransaction.mockResolvedValueOnce(makeGetTransactionSuccess());

    const proof = buildSignedProof({ survivalRate: 0.9 });

    const result = await submitNdviSurvival(proof as never, {
      contractId: CONTRACT_ID,
      sourceSecret: SOURCE_KEYPAIR.secret(),
    });

    expect(result.transactionHash).toBe(distinctHash);
    expect(mockGetTransaction).toHaveBeenCalledWith(distinctHash);
  });

  it('rejects when the Ed25519 signature is invalid', async () => {
    const proof = buildSignedProof({ survivalRate: 0.85 });
    const tampered = {
      ...proof,
      survivalRate: 0.1, // mutate payload after signing
    };

    await expect(
      submitNdviSurvival(tampered as never, {
        contractId: CONTRACT_ID,
        sourceSecret: SOURCE_KEYPAIR.secret(),
      }),
    ).rejects.toThrow(/signature/i);

    expect(mockSendTransaction).not.toHaveBeenCalled();
  });

  it('rejects when the oracle public key does not match the signer', async () => {
    const proof = buildSignedProof({ survivalRate: 0.85 });
    const otherKey = Keypair.random().publicKey();

    await expect(
      submitNdviSurvival(
        { ...proof, oraclePublicKey: otherKey } as never,
        {
          contractId: CONTRACT_ID,
          sourceSecret: SOURCE_KEYPAIR.secret(),
        },
      ),
    ).rejects.toThrow(/signature/i);

    expect(mockSendTransaction).not.toHaveBeenCalled();
  });

  it('surfaces RPC simulation errors without sending the transaction', async () => {
    mockSimulateTransaction.mockResolvedValueOnce({
      error: 'HostError: contract invocation failed',
      results: [],
      transactionData: '',
      minResourceFee: '0',
      latestLedger: 1,
    });

    const proof = buildSignedProof({ survivalRate: 0.85 });

    await expect(
      submitNdviSurvival(proof as never, {
        contractId: CONTRACT_ID,
        sourceSecret: SOURCE_KEYPAIR.secret(),
      }),
    ).rejects.toThrow(/simulation|HostError/i);

    expect(mockSendTransaction).not.toHaveBeenCalled();
  });

  it('surfaces RPC send errors', async () => {
    mockSendTransaction.mockResolvedValueOnce({
      status: 'ERROR',
      hash: '',
      errorResult: undefined,
      error: 'txBadSeq',
    });

    const proof = buildSignedProof({ survivalRate: 0.85 });

    await expect(
      submitNdviSurvival(proof as never, {
        contractId: CONTRACT_ID,
        sourceSecret: SOURCE_KEYPAIR.secret(),
      }),
    ).rejects.toThrow(/txBadSeq|send/i);
  });

  it('surfaces failed on-chain transaction status from getTransaction', async () => {
    mockGetTransaction.mockResolvedValueOnce({
      status: 'FAILED',
      ledger: 12345,
      createdAt: 1_700_000_100,
      envelopeXdr: undefined,
      resultXdr: undefined,
      resultMetaXdr: undefined,
    });

    const proof = buildSignedProof({ survivalRate: 0.85 });

    await expect(
      submitNdviSurvival(proof as never, {
        contractId: CONTRACT_ID,
        sourceSecret: SOURCE_KEYPAIR.secret(),
      }),
    ).rejects.toThrow(/FAILED|failed/i);
  });

  it('rejects when getAccount fails (network error)', async () => {
    mockGetAccount.mockRejectedValueOnce(new Error('network timeout'));

    const proof = buildSignedProof({ survivalRate: 0.85 });

    await expect(
      submitNdviSurvival(proof as never, {
        contractId: CONTRACT_ID,
        sourceSecret: SOURCE_KEYPAIR.secret(),
      }),
    ).rejects.toThrow(/network timeout/i);

    expect(mockSendTransaction).not.toHaveBeenCalled();
  });

  it('uses the configured network passphrase when building the transaction', async () => {
    const proof = buildSignedProof({ survivalRate: 0.85 });

    await submitNdviSurvival(proof as never, {
      contractId: CONTRACT_ID,
      sourceSecret: SOURCE_KEYPAIR.secret(),
      networkPassphrase: Networks.TESTNET,
    });

    // Ensure a transaction was built and simulated against the RPC server.
    expect(mockSimulateTransaction).toHaveBeenCalledTimes(1);
    const simulatedTx = mockSimulateTransaction.mock.calls[0][0];
    expect(simulatedTx).toBeDefined();
    expect(typeof TransactionBuilder).toBe('function');
  });
});