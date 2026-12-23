import {
  Address,
  BASE_FEE,
  Contract,
  Keypair,
  Networks,
  SorobanRpc,
  TransactionBuilder,
  nativeToScVal,
  xdr,
} from '@stellar/stellar-sdk';

export type EscrowFreezeMode = 'server-signed' | 'client-signed';

export interface InvokeEscrowFreezeParams {
  /** The tree/escrow identifier the dispute is being opened against. */
  treeId: string;
  /** The address of the account opening the dispute. */
  disputer: string;
  /** Optional human-readable reason for the dispute. */
  reason?: string;
  /** Optional evidence URI (e.g. IPFS hash) supporting the dispute. */
  evidenceUri?: string;
  /**
   * Signing mode. `server-signed` (default) signs and submits the transaction
   * using the configured server keypair and returns the real transaction hash.
   * `client-signed` builds and returns the unsigned transaction XDR for the
   * client to sign and submit.
   */
  mode?: EscrowFreezeMode;
}

export interface InvokeEscrowFreezeResult {
  /** Real Soroban transaction hash when submitted, otherwise the constructed XDR. */
  transactionHash: string;
  /** Constructed (unsigned) transaction XDR when `mode === 'client-signed'`. */
  xdr?: string;
  /** The mode used to build the result. */
  mode: EscrowFreezeMode;
}

export class EscrowFreezeError extends Error {
  constructor(
    message: string,
    public readonly cause?: unknown,
  ) {
    super(message);
    this.name = 'EscrowFreezeError';
  }
}

function getRequiredEnv(name: string): string {
  const value = process.env[name];
  if (!value || value.trim().length === 0) {
    throw new EscrowFreezeError(`Missing required environment variable: ${name}`);
  }
  return value.trim();
}

function getNetworkPassphrase(): string {
  const passphrase = process.env.STELLAR_NETWORK_PASSPHRASE;
  if (passphrase && passphrase.trim().length > 0) {
    return passphrase.trim();
  }
  const network = (process.env.STELLAR_NETWORK ?? 'testnet').toLowerCase();
  if (network === 'public' || network === 'mainnet') {
    return Networks.PUBLIC;
  }
  return Networks.TESTNET;
}

function getRpcUrl(): string {
  return (
    process.env.SOROBAN_RPC_URL?.trim() ||
    process.env.STELLAR_RPC_URL?.trim() ||
    'https://soroban-testnet.stellar.org'
  );
}

function getEscrowContractId(): string {
  return (
    process.env.ESCROW_CONTRACT_ID?.trim() ||
    process.env.TREE_ESCROW_CONTRACT_ID?.trim() ||
    getRequiredEnv('ESCROW_CONTRACT_ID')
  );
}

function getServerKeypair(): Keypair {
  const secret = getRequiredEnv('STELLAR_SERVER_SECRET');
  try {
    return Keypair.fromSecret(secret);
  } catch (error) {
    throw new EscrowFreezeError('Invalid STELLAR_SERVER_SECRET', error);
  }
}

function buildFreezeArgs(params: InvokeEscrowFreezeParams): xdr.ScVal[] {
  const args: xdr.ScVal[] = [
    nativeToScVal(params.treeId, { type: 'string' }),
    Address.fromString(params.disputer).toScVal(),
  ];

  if (params.reason !== undefined) {
    args.push(nativeToScVal(params.reason, { type: 'string' }));
  } else {
    args.push(nativeToScVal('', { type: 'string' }));
  }

  if (params.evidenceUri !== undefined) {
    args.push(nativeToScVal(params.evidenceUri, { type: 'string' }));
  } else {
    args.push(nativeToScVal('', { type: 'string' }));
  }

  return args;
}

/**
 * Builds a Soroban transaction invoking `freeze` (dispute) on the configured
 * tree-escrow contract.
 */
async function buildFreezeTransaction(
  params: InvokeEscrowFreezeParams,
  sourceAccount: string,
  server: SorobanRpc.Server,
  networkPassphrase: string,
) {
  const contractId = getEscrowContractId();
  const contract = new Contract(contractId);

  const account = await server.getAccount(sourceAccount);

  const tx = new TransactionBuilder(account, {
    fee: BASE_FEE,
    networkPassphrase,
  })
    .addOperation(contract.call('freeze', ...buildFreezeArgs(params)))
    .setTimeout(30)
    .build();

  const simulated = await server.simulateTransaction(tx);

  if (SorobanRpc.Api.isSimulationError(simulated)) {
    throw new EscrowFreezeError(
      `Soroban simulation failed: ${simulated.error}`,
    );
  }

  return SorobanRpc.assembleTransaction(tx, simulated).build();
}

/**
 * Invokes the Soroban escrow freeze/dispute entrypoint for a tree.
 *
 * - In `server-signed` mode (default), the transaction is signed with the
 *   configured server keypair, submitted to the network, and the real
 *   transaction hash is returned.
 * - In `client-signed` mode, the assembled (unsigned) transaction XDR is
 *   returned for the client to sign and submit.
 */
export async function invokeEscrowFreeze(
  params: InvokeEscrowFreezeParams,
): Promise<InvokeEscrowFreezeResult> {
  const mode: EscrowFreezeMode = params.mode ?? 'server-signed';

  if (!params.treeId || params.treeId.trim().length === 0) {
    throw new EscrowFreezeError('treeId is required');
  }
  if (!params.disputer || params.disputer.trim().length === 0) {
    throw new EscrowFreezeError('disputer is required');
  }

  const networkPassphrase = getNetworkPassphrase();
  const server = new SorobanRpc.Server(getRpcUrl(), { allowHttp: false });

  let sourceAccount: string;
  let signer: Keypair | undefined;

  if (mode === 'server-signed') {
    signer = getServerKeypair();
    sourceAccount = signer.publicKey();
  } else {
    sourceAccount = params.disputer;
  }

  let assembled: ReturnType<typeof buildFreezeTransaction> extends Promise<infer T>
    ? T
    : never;

  try {
    assembled = await buildFreezeTransaction(
      params,
      sourceAccount,
      server,
      networkPassphrase,
    );
  } catch (error) {
    if (error instanceof EscrowFreezeError) {
      throw error;
    }
    throw new EscrowFreezeError('Failed to build escrow freeze transaction', error);
  }

  if (mode === 'client-signed') {
    return {
      transactionHash: assembled.toXDR(),
      xdr: assembled.toXDR(),
      mode,
    };
  }

  if (!signer) {
    throw new EscrowFreezeError('Server signer unavailable');
  }

  assembled.sign(signer);

  let sendResponse: SorobanRpc.Api.SendTransactionResponse;
  try {
    sendResponse = await server.sendTransaction(assembled);
  } catch (error) {
    throw new EscrowFreezeError('Failed to submit escrow freeze transaction', error);
  }

  if (sendResponse.status === 'ERROR') {
    throw new EscrowFreezeError(
      `Soroban submission failed: ${JSON.stringify(sendResponse.errorResult ?? sendResponse.status)}`,
    );
  }

  const hash = sendResponse.hash;

  // Poll for confirmation so callers can rely on the transaction being applied.
  const deadline = Date.now() + 30_000;
  let status: SorobanRpc.Api.GetTransactionStatus | undefined;

  while (Date.now() < deadline) {
    const result = await server.getTransaction(hash);
    status = result.status;

    if (status === SorobanRpc.Api.GetTransactionStatus.SUCCESS) {
      return { transactionHash: hash, mode };
    }
    if (status === SorobanRpc.Api.GetTransactionStatus.FAILED) {
      throw new EscrowFreezeError(
        `Escrow freeze transaction failed on-chain: ${hash}`,
      );
    }

    await new Promise((resolve) => setTimeout(resolve, 1_000));
  }

  throw new EscrowFreezeError(
    `Timed out waiting for escrow freeze transaction confirmation: ${hash}`,
  );
}
</｜｜DSML｜｜ parameter>
</｜｜DSML｜｜ invoke>
</｜｜DSML｜｜ calls>