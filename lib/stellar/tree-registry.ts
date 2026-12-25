import {
  Address,
  Contract,
  Keypair,
  Networks,
  rpc,
  TransactionBuilder,
  scValToNative,
  xdr,
} from '@stellar/stellar-sdk';
import type { NetworkType } from '@/lib/types/wallet';

const SOROBAN_RPC: Record<NetworkType, string> = {
  testnet: 'https://soroban-testnet.stellar.org',
  mainnet: 'https://soroban-mainnet.stellar.org',
};

export interface TreeRegistrationInput {
  eventId: string;
  assetId: string;
  species: string;
  region: string;
  sponsor: string;
  planter: string;
  network: NetworkType;
}

export interface TreeRegistrationResult {
  treeRegistryId: number;
  txHash: string;
  network: NetworkType;
}

export type TreeRegistrar = (input: TreeRegistrationInput) => Promise<TreeRegistrationResult>;

export function getTreeTaggingNetwork(): NetworkType {
  return process.env.NEXT_PUBLIC_STELLAR_NETWORK === 'mainnet' ? 'mainnet' : 'testnet';
}

function getNetworkPassphrase(network: NetworkType): string {
  return network === 'mainnet' ? Networks.PUBLIC : Networks.TESTNET;
}

function getContractId(network: NetworkType): string {
  const envKey =
    network === 'mainnet' ? 'TREE_REGISTRY_CONTRACT_MAINNET' : 'TREE_REGISTRY_CONTRACT_TESTNET';
  const id = process.env[envKey] ?? process.env.TREE_REGISTRY_CONTRACT_ID;
  if (!id) {
    throw new Error(
      `${envKey} environment variable is not set; configure the Soroban tree registry contract`
    );
  }
  return id;
}

function getSignerKeypair(): Keypair {
  const secret = process.env.TREE_REGISTRY_SIGNER_SECRET ?? process.env.STELLAR_FEE_PAYER_SECRET;
  if (!secret) {
    throw new Error(
      'TREE_REGISTRY_SIGNER_SECRET (or STELLAR_FEE_PAYER_SECRET) environment variable is not set'
    );
  }
  return Keypair.fromSecret(secret);
}

function normalizeTreeId(native: unknown): number {
  const id = Number(native);
  if (!Number.isSafeInteger(id) || id < 0) {
    throw new Error('Tree registry returned an invalid tree id');
  }
  return id;
}

function parseTreeRegistryId(simResult: unknown): number {
  const retval = (
    simResult as {
      result?: { retval?: unknown };
    }
  ).result?.retval;
  if (!retval) throw new Error('Tree registry simulation did not return a tree id');
  return normalizeTreeId(scValToNative(retval as xdr.ScVal));
}

async function pollForConfirmation(
  server: rpc.Server,
  txHash: string,
  maxAttempts = 20,
  intervalMs = 1500
): Promise<number | null> {
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
    const result = await server.getTransaction(txHash);
    if (result.status === rpc.Api.GetTransactionStatus.SUCCESS) {
      return result.returnValue ? normalizeTreeId(scValToNative(result.returnValue)) : null;
    }
    if (result.status === rpc.Api.GetTransactionStatus.FAILED) {
      throw new Error(
        `Tree registry transaction failed: ${result.resultMetaXdr?.toXDR('base64') ?? 'unknown'}`
      );
    }
  }
  throw new Error('Tree registry transaction confirmation timed out');
}

/**
 * Mints a tree on the Soroban tree registry using the backend's authorized
 * escrow account. The server-side signer must be the escrow address
 * configured on the deployed registry contract.
 */
export const registerTreeOnSoroban: TreeRegistrar = async (input) => {
  const { network } = input;
  const contractId = getContractId(network);
  const signer = getSignerKeypair();
  const server = new rpc.Server(SOROBAN_RPC[network], { allowHttp: false });
  const account = await server.getAccount(signer.publicKey());
  const contract = new Contract(contractId);
  const transaction = new TransactionBuilder(account, {
    fee: '1000000',
    networkPassphrase: getNetworkPassphrase(network),
  })
    .addOperation(
      contract.call(
        'mint_tree',
        new Address(input.sponsor).toScVal(),
        xdr.ScVal.scvString(input.species),
        xdr.ScVal.scvString(input.region),
        new Address(input.planter).toScVal()
      )
    )
    .setTimeout(30)
    .build();

  const simulation = await server.simulateTransaction(transaction);
  if (rpc.Api.isSimulationError(simulation)) {
    throw new Error(`Tree registry simulation failed: ${simulation.error ?? 'unknown error'}`);
  }
  const simulatedTreeId = parseTreeRegistryId(simulation);
  const prepared = rpc.assembleTransaction(transaction, simulation).build();
  prepared.sign(signer);
  const sent = await server.sendTransaction(prepared);
  if (sent.status === 'ERROR') {
    throw new Error(
      `Tree registry submission failed: ${sent.errorResult?.toXDR('base64') ?? 'unknown'}`
    );
  }
  if (sent.status === 'TRY_AGAIN_LATER') {
    throw new Error('Tree registry RPC is busy; retry registration shortly');
  }
  const confirmedTreeId = await pollForConfirmation(server, sent.hash);
  return { treeRegistryId: confirmedTreeId ?? simulatedTreeId, txHash: sent.hash, network };
};
