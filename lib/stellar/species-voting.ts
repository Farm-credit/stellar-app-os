/**
 * Species Voting — On-chain governance for adding new tree species
 *
 * Token holders can propose and vote for new species to be added to the
 * species catalogue. Voting power is proportional to TREE token holdings.
 */

import {
  Account,
  BASE_FEE,
  Contract,
  Horizon,
  Keypair,
  SorobanRpc,
  TransactionBuilder,
  nativeToScVal,
  scValToNative,
  type xdr,
} from '@stellar/stellar-sdk';
import type { NetworkType } from '@/lib/types/wallet';
import { networkConfig } from '@/lib/config/network';

const TX_TIMEOUT_SECONDS = 300;

// ── Types ─────────────────────────────────────────────────────────────────────

export enum ProposalStatus {
  Active = 'active',
  Passed = 'passed',
  Rejected = 'rejected',
  Executed = 'executed',
}

export interface ProposalRecord {
  id: number;
  slug: string;
  name: string;
  co2_scaled: bigint;
  maturity_years: number;
  proposer: string;
  votes_for: bigint;
  votes_against: bigint;
  status: ProposalStatus;
  created_at: number;
  voting_ends_at: number;
}

export interface VoteRecord {
  voter: string;
  vote_for: boolean;
  power: bigint;
  voted_at: number;
}

// ── Contract configuration ─────────────────────────────────────────────────────

export const SPECIES_VOTING_CONTRACT_TESTNET =
  (process.env.NEXT_PUBLIC_SPECIES_VOTING_CONTRACT_TESTNET as string) ?? '';
export const SPECIES_VOTING_CONTRACT_MAINNET =
  (process.env.NEXT_PUBLIC_SPECIES_VOTING_CONTRACT_MAINNET as string) ?? '';

export function getSpeciesVotingContract(network: NetworkType): string {
  const address =
    network === 'mainnet' ? SPECIES_VOTING_CONTRACT_MAINNET : SPECIES_VOTING_CONTRACT_TESTNET;
  if (!address) {
    throw new Error(
      `Species voting contract not configured for ${network} network. Check your environment variables.`
    );
  }
  return address;
}

// ── Transaction builders ───────────────────────────────────────────────────────

/**
 * A generic helper to build a transaction for a contract call.
 * @private
 */
async function buildContractCallTransaction(
  userPublicKey: string,
  network: NetworkType,
  operation: xdr.Operation
): Promise<{ transactionXdr: string; networkPassphrase: string }> {
  const server = new Horizon.Server(networkConfig.horizonUrl);
  const userAccount = await server.loadAccount(userPublicKey);
  const networkPassphrase = networkConfig.networkPassphrase;

  const transaction = new TransactionBuilder(userAccount, {
    fee: BASE_FEE,
    networkPassphrase,
    timebounds: await server.fetchTimebounds(TX_TIMEOUT_SECONDS),
  })
    .addOperation(operation)
    .build();

  return {
    transactionXdr: transaction.toXDR(),
    networkPassphrase,
  };
}

/**
 * Build a transaction to propose a new species.
 */
export async function buildProposeSpeciesTransaction(
  proposerPublicKey: string,
  slug: string,
  name: string,
  co2_scaled: bigint,
  maturity_years: number,
  network: NetworkType
): Promise<{ transactionXdr: string; networkPassphrase: string }> {
  if (co2_scaled <= 0n) {
    throw new Error('co2_scaled must be positive');
  }
  if (maturity_years === 0) {
    throw new Error('maturity_years must be > 0');
  }

  const contract = new Contract(getSpeciesVotingContract(network));
  const operation = contract.call('propose_species', {
    slug,
    name,
    co2_scaled,
    maturity_years,
  });

  return buildContractCallTransaction(proposerPublicKey, network, operation);
}

/**
 * Build a transaction to vote on a proposal.
 */
export async function buildVoteTransaction(
  voterPublicKey: string,
  proposalId: number,
  voteFor: boolean,
  network: NetworkType
): Promise<{ transactionXdr: string; networkPassphrase: string }> {
  const contract = new Contract(getSpeciesVotingContract(network));
  const operation = contract.call('vote', {
    proposal_id: proposalId,
    vote_for: voteFor,
  });

  return buildContractCallTransaction(voterPublicKey, network, operation);
}

/**
 * Build a transaction to execute a passed proposal.
 */
export async function buildExecuteProposalTransaction(
  executorPublicKey: string,
  proposalId: number,
  network: NetworkType
): Promise<{ transactionXdr: string; networkPassphrase: string }> {
  const contract = new Contract(getSpeciesVotingContract(network));
  const operation = contract.call('execute_proposal', {
    proposal_id: proposalId,
  });

  return buildContractCallTransaction(executorPublicKey, network, operation);
}

// ── Read-only Functions ───────────────────────────────────────────────────────

function toBigIntField(value: unknown, fieldName: string): bigint {
  if (typeof value === 'bigint') return value;
  if (typeof value === 'number' && Number.isInteger(value)) return BigInt(value);
  if (typeof value === 'string' && /^-?\d+$/.test(value.trim())) return BigInt(value.trim());
  throw new Error(`Invalid bigint value for proposal field "${fieldName}"`);
}

function toNumberField(value: unknown, fieldName: string): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'bigint') return Number(value);
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  throw new Error(`Invalid numeric value for proposal field "${fieldName}"`);
}

function parseProposalStatus(rawStatus: unknown): ProposalStatus {
  let candidate: string | undefined;
  if (typeof rawStatus === 'string') {
    candidate = rawStatus.toLowerCase();
  } else if (Array.isArray(rawStatus) && typeof rawStatus[0] === 'string') {
    candidate = rawStatus[0].toLowerCase();
  } else if (
    typeof rawStatus === 'object' &&
    rawStatus !== null &&
    'tag' in rawStatus &&
    typeof (rawStatus as { tag: unknown }).tag === 'string'
  ) {
    candidate = (rawStatus as { tag: string }).tag.toLowerCase();
  }

  switch (candidate) {
    case ProposalStatus.Active:
      return ProposalStatus.Active;
    case ProposalStatus.Passed:
      return ProposalStatus.Passed;
    case ProposalStatus.Rejected:
      return ProposalStatus.Rejected;
    case ProposalStatus.Executed:
      return ProposalStatus.Executed;
    default:
      throw new Error(`Unknown proposal status: ${String(rawStatus)}`);
  }
}

/**
 * Fetches a single proposal's details from the contract via Soroban RPC simulation.
 * This is a read-only operation and does not require a funded signer or transaction submission.
 */
export async function getProposal(
  proposalId: number,
  network: NetworkType
): Promise<ProposalRecord> {
  const rpcUrl = networkConfig.sorobanRpcUrl;
  if (!rpcUrl) {
    throw new Error('Soroban RPC URL not configured. Check NEXT_PUBLIC_SOROBAN_RPC_URL.');
  }

  const server = new SorobanRpc.Server(rpcUrl, { allowHttp: rpcUrl.startsWith('http://') });
  const contract = new Contract(getSpeciesVotingContract(network));

  const operation = contract.call('get_proposal', nativeToScVal(proposalId, { type: 'u64' }));
  const probeAccount = new Account(Keypair.random().publicKey(), '0');
  const tx = new TransactionBuilder(probeAccount, {
    fee: BASE_FEE,
    networkPassphrase: networkConfig.networkPassphrase,
  })
    .addOperation(operation)
    .setTimeout(0)
    .build();

  const simResult = await server.simulateTransaction(tx);

  if (SorobanRpc.Api.isSimulationError(simResult)) {
    throw new Error(`Failed to fetch proposal #${proposalId}: ${simResult.error}`);
  }

  const retval = simResult.result?.retval;
  if (!retval) {
    throw new Error(`Failed to fetch proposal #${proposalId}: empty simulation result.`);
  }

  const parsedResult = scValToNative(retval);
  if (typeof parsedResult !== 'object' || parsedResult === null) {
    throw new Error(`Unexpected contract response shape for proposal #${proposalId}.`);
  }

  const raw = parsedResult as Record<string, unknown>;

  return {
    id: toNumberField(raw.id, 'id'),
    slug: String(raw.slug ?? ''),
    name: String(raw.name ?? ''),
    co2_scaled: toBigIntField(raw.co2_scaled, 'co2_scaled'),
    maturity_years: toNumberField(raw.maturity_years, 'maturity_years'),
    proposer: String(raw.proposer ?? ''),
    votes_for: toBigIntField(raw.votes_for, 'votes_for'),
    votes_against: toBigIntField(raw.votes_against, 'votes_against'),
    status: parseProposalStatus(raw.status),
    created_at: toNumberField(raw.created_at, 'created_at'),
    voting_ends_at: toNumberField(raw.voting_ends_at, 'voting_ends_at'),
  };
}

// ── Helpers ───────────────────────────────────────────────────────────────────

/**
 * Calculate the percentage of votes in favor.
 */
export function calculateVotePercentage(votesFor: bigint, votesAgainst: bigint): number {
  const total = votesFor + votesAgainst;
  if (total === 0n) return 0;

  // Use bigint arithmetic to avoid precision loss before converting to a number.
  // Multiply by 10000 to get two decimal places of precision.
  return Number((votesFor * 10000n) / total) / 100;
}

/**
 * Check if a proposal is still within its voting period.
 */
export function isVotingActive(votingEndsAt: number): boolean {
  return Date.now() / 1000 < votingEndsAt;
}

/**
 * Format the remaining voting time.
 */
export function formatVotingTimeRemaining(votingEndsAt: number): string {
  const now = Date.now() / 1000;
  const remaining = votingEndsAt - now;

  if (remaining <= 0) return 'Voting ended';

  const days = Math.floor(remaining / 86400);
  const hours = Math.floor((remaining % 86400) / 3600);

  if (days > 0) return `${days} day${days > 1 ? 's' : ''} remaining`;
  if (hours > 0) return `${hours} hour${hours > 1 ? 's' : ''} remaining`;
  return 'Less than 1 hour remaining';
}
