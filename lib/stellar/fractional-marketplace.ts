import {
  Account,
  Address,
  Contract,
  Keypair,
  Networks,
  SorobanRpc,
  TransactionBuilder,
  nativeToScVal,
  scValToNative,
  xdr,
} from '@stellar/stellar-sdk';
import type { NetworkType } from '@/lib/types/wallet';

export type FractionalizationContractKind = 'impact' | 'carbon';

export type WalletSigner = (transactionXdr: string, networkPassphrase: string) => Promise<string>;

const FALLBACK_RPC: Record<NetworkType, string> = {
  testnet: 'https://soroban-testnet.stellar.org',
  mainnet: 'https://soroban-mainnet.stellar.org',
};

export interface OnChainImpactPlot {
  id: number;
  steward: string;
  verifier: string;
  paymentToken: string;
  totalShares: number;
  sharePrice: bigint;
  targetAmount: bigint;
  deadline: number;
  status: string;
  active: boolean;
  totalContributed: bigint;
  beneficiaryCount: number;
  sharesMinted: bigint;
  metadata: {
    region: string;
    treeCount: number;
    co2OffsetKg: number;
    verificationId: string;
  };
}

export interface OnChainShareCertificate {
  tokenId: number;
  plotId: number;
  owner: string;
  shares: number;
  steward: string;
  mintedAt: number;
}

export interface OnChainCarbonProject {
  id: number;
  owner: string;
  totalTonnes: number;
  soldTonnes: number;
  retiredTonnes: number;
  pricePerTonne: bigint;
  active: boolean;
}

function envKey(kind: FractionalizationContractKind, network: NetworkType): string {
  if (kind === 'carbon') {
    return network === 'mainnet'
      ? 'CARBON_FRACTIONALIZATION_CONTRACT_MAINNET'
      : 'CARBON_FRACTIONALIZATION_CONTRACT_TESTNET';
  }
  return network === 'mainnet'
    ? 'IMPACT_FRACTIONALIZATION_CONTRACT_MAINNET'
    : 'IMPACT_FRACTIONALIZATION_CONTRACT_TESTNET';
}

function publicEnvKey(kind: FractionalizationContractKind, network: NetworkType): string {
  if (kind === 'carbon') {
    return network === 'mainnet'
      ? 'NEXT_PUBLIC_CARBON_FRACTIONALIZATION_CONTRACT_MAINNET'
      : 'NEXT_PUBLIC_CARBON_FRACTIONALIZATION_CONTRACT_TESTNET';
  }
  return network === 'mainnet'
    ? 'NEXT_PUBLIC_IMPACT_FRACTIONALIZATION_CONTRACT_MAINNET'
    : 'NEXT_PUBLIC_IMPACT_FRACTIONALIZATION_CONTRACT_TESTNET';
}

export function getFractionalizationContractAddress(
  kind: FractionalizationContractKind,
  network: NetworkType
): string | undefined {
  return process.env[envKey(kind, network)] ?? process.env[publicEnvKey(kind, network)];
}

function requireContractAddress(kind: FractionalizationContractKind, network: NetworkType): string {
  const address = getFractionalizationContractAddress(kind, network);
  if (!address) {
    throw new Error(
      `${kind === 'impact' ? 'Impact' : 'Carbon'} fractionalization contract is not configured for ${network}.`
    );
  }
  return address;
}

function getRpcUrl(network: NetworkType): string {
  return process.env.NEXT_PUBLIC_SOROBAN_RPC_URL || FALLBACK_RPC[network];
}

function getPassphrase(network: NetworkType): string {
  return network === 'mainnet' ? Networks.PUBLIC : Networks.TESTNET;
}

function toNumber(value: unknown, field: string): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'bigint') return Number(value);
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  throw new Error(`Contract returned an invalid number for ${field}.`);
}

function toBigInt(value: unknown, fallback = 0n): bigint {
  if (typeof value === 'bigint') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return BigInt(Math.trunc(value));
  if (typeof value === 'string' && /^-?\d+$/.test(value.trim())) return BigInt(value.trim());
  return fallback;
}

function asRecord(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null) {
    throw new Error('Contract returned an unexpected response shape.');
  }
  return value as Record<string, unknown>;
}

async function simulateRead(
  kind: FractionalizationContractKind,
  method: string,
  args: xdr.ScVal[],
  network: NetworkType
): Promise<unknown> {
  const rpc = new SorobanRpc.Server(getRpcUrl(network), {
    allowHttp: getRpcUrl(network).startsWith('http://'),
  });
  const contract = new Contract(requireContractAddress(kind, network));
  const probe = new Account(Keypair.random().publicKey(), '0');
  const transaction = new TransactionBuilder(probe, {
    fee: '100',
    networkPassphrase: getPassphrase(network),
  })
    .addOperation(contract.call(method, ...args))
    .setTimeout(30)
    .build();

  const simulation = await rpc.simulateTransaction(transaction);
  if (SorobanRpc.Api.isSimulationError(simulation)) {
    throw new Error(simulation.error ?? `Unable to simulate ${method}.`);
  }
  const retval = simulation.result?.retval;
  if (!retval) return undefined;
  return scValToNative(retval);
}

async function invokeWithWallet(
  kind: FractionalizationContractKind,
  method: string,
  sourceAddress: string,
  args: xdr.ScVal[],
  network: NetworkType,
  signTransaction: WalletSigner
): Promise<{ txHash: string; returnValue: unknown }> {
  const rpc = new SorobanRpc.Server(getRpcUrl(network), {
    allowHttp: getRpcUrl(network).startsWith('http://'),
  });
  const contract = new Contract(requireContractAddress(kind, network));
  const sourceAccount = await rpc.getAccount(sourceAddress);
  const transaction = new TransactionBuilder(sourceAccount, {
    fee: '1000000',
    networkPassphrase: getPassphrase(network),
  })
    .addOperation(contract.call(method, ...args))
    .setTimeout(120)
    .build();

  const simulation = await rpc.simulateTransaction(transaction);
  if (SorobanRpc.Api.isSimulationError(simulation)) {
    throw new Error(simulation.error ?? `Unable to simulate ${method}.`);
  }
  const prepared = SorobanRpc.assembleTransaction(transaction, simulation).build();
  const signedXdr = await signTransaction(prepared.toXDR(), getPassphrase(network));
  const submitted = await rpc.sendTransaction(
    TransactionBuilder.fromXDR(signedXdr, getPassphrase(network))
  );
  if (submitted.status === 'ERROR') {
    throw new Error(
      `Transaction submission failed: ${submitted.errorResult?.toXDR('base64') ?? 'unknown error'}`
    );
  }

  for (let attempt = 0; attempt < 20; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 1_500));
    const result = await rpc.getTransaction(submitted.hash);
    if (result.status === SorobanRpc.Api.GetTransactionStatus.SUCCESS) {
      return {
        txHash: submitted.hash,
        returnValue: result.returnValue ? scValToNative(result.returnValue) : undefined,
      };
    }
    if (result.status === SorobanRpc.Api.GetTransactionStatus.FAILED) {
      throw new Error(
        `Transaction failed: ${result.resultMetaXdr?.toXDR('base64') ?? 'unknown error'}`
      );
    }
  }
  throw new Error(
    'Transaction confirmation timed out. Check the transaction hash before retrying.'
  );
}

function parseImpactPlot(raw: unknown): OnChainImpactPlot {
  const plot = asRecord(raw);
  const metadata = asRecord(plot.metadata);
  const status = plot.status;
  return {
    id: toNumber(plot.id, 'id'),
    steward: String(plot.steward ?? ''),
    verifier: String(plot.verifier ?? ''),
    paymentToken: String(plot.payment_token ?? ''),
    totalShares: toNumber(plot.total_shares, 'total_shares'),
    sharePrice: toBigInt(plot.share_price),
    targetAmount: toBigInt(plot.target_amount),
    deadline: toNumber(plot.deadline, 'deadline'),
    status: typeof status === 'string' ? status : JSON.stringify(status ?? 'Unknown'),
    active: Boolean(plot.active),
    totalContributed: toBigInt(plot.total_contributed),
    beneficiaryCount: toNumber(plot.beneficiary_count, 'beneficiary_count'),
    sharesMinted: toBigInt(plot.shares_minted),
    metadata: {
      region: String(metadata.region ?? ''),
      treeCount: toNumber(metadata.tree_count, 'tree_count'),
      co2OffsetKg: toNumber(metadata.co2_offset_kg, 'co2_offset_kg'),
      verificationId: String(metadata.verification_id ?? ''),
    },
  };
}

function parseShareCertificate(raw: unknown): OnChainShareCertificate {
  const certificate = asRecord(raw);
  return {
    tokenId: toNumber(certificate.token_id, 'token_id'),
    plotId: toNumber(certificate.plot_id, 'plot_id'),
    owner: String(certificate.owner ?? ''),
    shares: toNumber(certificate.shares, 'shares'),
    steward: String(certificate.steward ?? ''),
    mintedAt: toNumber(certificate.minted_at, 'minted_at'),
  };
}

function parseCarbonProject(raw: unknown): OnChainCarbonProject {
  const project = asRecord(raw);
  return {
    id: toNumber(project.id, 'id'),
    owner: String(project.owner ?? ''),
    totalTonnes: toNumber(project.total_tonnes, 'total_tonnes'),
    soldTonnes: toNumber(project.sold_tonnes, 'sold_tonnes'),
    retiredTonnes: toNumber(project.retired_tonnes, 'retired_tonnes'),
    pricePerTonne: toBigInt(project.price_per_tonne),
    active: Boolean(project.active),
  };
}

export async function getImpactPlot(
  plotId: number,
  network: NetworkType
): Promise<OnChainImpactPlot> {
  const result = await simulateRead(
    'impact',
    'get_plot',
    [nativeToScVal(BigInt(plotId), { type: 'u32' })],
    network
  );
  return parseImpactPlot(result);
}

export async function getImpactCertificateOf(
  plotId: number,
  owner: string,
  network: NetworkType
): Promise<number | null> {
  const result = await simulateRead(
    'impact',
    'certificate_of',
    [nativeToScVal(BigInt(plotId), { type: 'u32' }), new Address(owner).toScVal()],
    network
  );
  if (result === undefined || result === null) return null;
  return toNumber(result, 'token_id');
}

export async function getImpactShareCertificate(
  tokenId: number,
  network: NetworkType
): Promise<OnChainShareCertificate | null> {
  const result = await simulateRead(
    'impact',
    'get_certificate',
    [nativeToScVal(BigInt(tokenId), { type: 'u64' })],
    network
  );
  if (result === undefined || result === null) return null;
  return parseShareCertificate(result);
}

export async function getImpactSharesOf(
  plotId: number,
  owner: string,
  network: NetworkType
): Promise<number> {
  const result = await simulateRead(
    'impact',
    'shares_of',
    [nativeToScVal(BigInt(plotId), { type: 'u32' }), new Address(owner).toScVal()],
    network
  );
  return toNumber(result ?? 0, 'shares');
}

export async function getCarbonProject(
  projectId: number,
  network: NetworkType
): Promise<OnChainCarbonProject> {
  const result = await simulateRead(
    'carbon',
    'get_project',
    [nativeToScVal(BigInt(projectId), { type: 'u32' })],
    network
  );
  return parseCarbonProject(result);
}

export async function getCarbonHolding(
  projectId: number,
  holder: string,
  network: NetworkType
): Promise<number> {
  const result = await simulateRead(
    'carbon',
    'holding',
    [nativeToScVal(BigInt(projectId), { type: 'u32' }), new Address(holder).toScVal()],
    network
  );
  return toNumber(result ?? 0, 'holding');
}

export async function buyImpactShares(params: {
  buyer: string;
  plotId: number;
  amount: bigint;
  network: NetworkType;
  signTransaction: WalletSigner;
}): Promise<string> {
  const { txHash } = await invokeWithWallet(
    'impact',
    'contribute',
    params.buyer,
    [
      new Address(params.buyer).toScVal(),
      nativeToScVal(BigInt(params.plotId), { type: 'u32' }),
      nativeToScVal(params.amount, { type: 'i128' }),
    ],
    params.network,
    params.signTransaction
  );
  return txHash;
}

export async function buyCarbonShares(params: {
  buyer: string;
  projectId: number;
  tonnes: bigint;
  network: NetworkType;
  signTransaction: WalletSigner;
}): Promise<string> {
  const { txHash } = await invokeWithWallet(
    'carbon',
    'buy',
    params.buyer,
    [
      new Address(params.buyer).toScVal(),
      nativeToScVal(BigInt(params.projectId), { type: 'u32' }),
      nativeToScVal(params.tonnes, { type: 'i128' }),
    ],
    params.network,
    params.signTransaction
  );
  return txHash;
}

export async function transferImpactShares(params: {
  owner: string;
  to: string;
  tokenId: number;
  shares: number;
  network: NetworkType;
  signTransaction: WalletSigner;
}): Promise<string> {
  const { txHash } = await invokeWithWallet(
    'impact',
    'transfer_shares',
    params.owner,
    [
      new Address(params.owner).toScVal(),
      new Address(params.to).toScVal(),
      nativeToScVal(BigInt(params.tokenId), { type: 'u64' }),
      nativeToScVal(BigInt(params.shares), { type: 'i128' }),
    ],
    params.network,
    params.signTransaction
  );
  return txHash;
}

export async function transferCarbonShares(params: {
  from: string;
  to: string;
  projectId: number;
  tonnes: number;
  network: NetworkType;
  signTransaction: WalletSigner;
}): Promise<string> {
  const { txHash } = await invokeWithWallet(
    'carbon',
    'transfer',
    params.from,
    [
      new Address(params.from).toScVal(),
      new Address(params.to).toScVal(),
      nativeToScVal(BigInt(params.projectId), { type: 'u32' }),
      nativeToScVal(BigInt(params.tonnes), { type: 'i128' }),
    ],
    params.network,
    params.signTransaction
  );
  return txHash;
}

export async function redeemImpactCertificate(params: {
  holder: string;
  tokenId: number;
  network: NetworkType;
  signTransaction: WalletSigner;
}): Promise<{ txHash: string; tokenId: number }> {
  const { txHash, returnValue } = await invokeWithWallet(
    'impact',
    'redeem_certificate',
    params.holder,
    [new Address(params.holder).toScVal(), nativeToScVal(BigInt(params.tokenId), { type: 'u64' })],
    params.network,
    params.signTransaction
  );
  const redeemed = returnValue ? parseShareCertificate(returnValue) : null;
  return { txHash, tokenId: redeemed?.tokenId ?? params.tokenId };
}

export async function redeemImpactCertificateForPlot(params: {
  holder: string;
  plotId: number;
  network: NetworkType;
  signTransaction: WalletSigner;
}): Promise<{ txHash: string; tokenId: number }> {
  const tokenId = await getImpactCertificateOf(params.plotId, params.holder, params.network);
  if (tokenId === null) {
    throw new Error('No fractional certificate was found for this wallet and plot.');
  }
  return redeemImpactCertificate({
    holder: params.holder,
    tokenId,
    network: params.network,
    signTransaction: params.signTransaction,
  });
}
