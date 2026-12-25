/**
 * Farmer cooperative service — Issue #1431
 *
 * Implements cooperative formation, project pooling and collective bargaining
 * for the farmer marketplace:
 *
 *  - forming a cooperative and managing membership (founder / admin / member)
 *  - pooling marketplace projects contributed by members
 *  - evaluating the pool against a tiered volume-discount curve
 *  - running bargaining rounds: buyer offers, member voting, quorum resolution
 *
 * Domain functions remain synchronous for unit-test compatibility. API routes
 * hydrate and persist the aggregate through PostgreSQL at request boundaries;
 * optimistic revisions prevent stale server instances from silently overwriting
 * a newer aggregate snapshot.
 */

import { randomUUID } from 'node:crypto';
import { getPool } from '@/lib/db/client';
import { StrKey } from '@stellar/stellar-sdk';
import type { ProjectType, VerificationStatus } from '@/lib/types/carbon';
import type {
  AddMemberInput,
  AddPooledProjectInput,
  BargainingRound,
  CollectiveBargainingTerms,
  Cooperative,
  CooperativeMember,
  CooperativeMemberShareInput,
  CooperativePayout,
  CooperativeStatus,
  CooperativeSummary,
  CreateBargainingRoundInput,
  CreateCooperativeInput,
  DiscountTier,
  ListCooperativesFilter,
  PooledProject,
  RecordCooperativePayoutInput,
  SubmitBuyerOfferInput,
  VoteOnOfferInput,
} from '@/lib/types/cooperative';

// ── Constants ─────────────────────────────────────────────────────────────────

export const DEFAULT_MIN_MEMBERS_TO_BARGAIN = 3;
export const DEFAULT_BARGAINING_QUORUM_PERCENT = 60;
export const DEFAULT_BARGAINING_DEADLINE_HOURS = 72;

/**
 * Volume-discount curve applied to the pooled quantity. Tier boundaries are
 * inclusive lower bounds; a pool that exactly hits 1 000 t unlocks 6 %.
 */
export const COOPERATIVE_DISCOUNT_TIERS: readonly DiscountTier[] = [
  { minTons: 0, discountPercent: 0 },
  { minTons: 500, discountPercent: 3 },
  { minTons: 1_000, discountPercent: 6 },
  { minTons: 2_500, discountPercent: 10 },
  { minTons: 5_000, discountPercent: 15 },
  { minTons: 10_000, discountPercent: 20 },
];

// ── Errors ────────────────────────────────────────────────────────────────────

/** Domain error carrying the HTTP status the route layer should return. */
export class CooperativeError extends Error {
  status: number;
  code: string;

  constructor(message: string, status = 400, code = 'invalid_request') {
    super(message);
    this.name = 'CooperativeError';
    this.status = status;
    this.code = code;
  }
}

function invalid(message: string): CooperativeError {
  return new CooperativeError(message, 400, 'invalid_request');
}

function notFound(message: string): CooperativeError {
  return new CooperativeError(message, 404, 'not_found');
}

function conflict(message: string): CooperativeError {
  return new CooperativeError(message, 409, 'conflict');
}

function forbidden(message: string): CooperativeError {
  return new CooperativeError(message, 403, 'forbidden');
}

// ── Store (swap for a database in production) ─────────────────────────────────

const store: { cooperatives: Map<string, Cooperative>; seq: number } = {
  cooperatives: new Map(),
  seq: 0,
};
const storeRevisions = new Map<string, number>();

/** Hydrate the process cache from durable cooperative snapshots when configured. */
export async function loadCooperativeStoreFromDatabase(): Promise<void> {
  if (!process.env.DATABASE_URL) return;
  const { rows } = await getPool().query<{
    cooperative_id: string;
    payload: Cooperative;
    revision: number;
  }>('SELECT cooperative_id, payload, revision FROM cooperative_documents ORDER BY cooperative_id');
  store.cooperatives.clear();
  storeRevisions.clear();
  for (const row of rows) {
    const cooperative =
      typeof row.payload === 'string' ? (JSON.parse(row.payload) as Cooperative) : row.payload;
    store.cooperatives.set(row.cooperative_id, cooperative);
    storeRevisions.set(row.cooperative_id, Number(row.revision));
  }
}

/** Persist a changed aggregate using compare-and-swap to detect stale writers. */
export async function persistCooperativeToDatabase(cooperativeId: string): Promise<void> {
  if (!process.env.DATABASE_URL) return;
  const cooperative = store.cooperatives.get(cooperativeId);
  if (!cooperative) throw notFound(`Cooperative ${cooperativeId} not found`);
  const expectedRevision = storeRevisions.get(cooperativeId) ?? 0;
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    await client.query(
      `INSERT INTO cooperatives (id, name, description, region, founder_id, status, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, NOW())
       ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, description = EXCLUDED.description,
         region = EXCLUDED.region, status = EXCLUDED.status, updated_at = NOW()`,
      [
        cooperative.id,
        cooperative.name,
        cooperative.description,
        cooperative.region,
        cooperative.founderId,
        cooperative.status,
        cooperative.createdAt,
      ]
    );
    const { rowCount, rows } = await client.query<{ revision: number }>(
      `INSERT INTO cooperative_documents (cooperative_id, payload, revision)
       VALUES ($1, $2::jsonb, 1)
       ON CONFLICT (cooperative_id) DO UPDATE
         SET payload = EXCLUDED.payload, revision = cooperative_documents.revision + 1,
             updated_at = NOW()
         WHERE cooperative_documents.revision = $3
       RETURNING revision`,
      [cooperativeId, JSON.stringify(cooperative), expectedRevision]
    );
    if (!rowCount) throw conflict('Cooperative changed in another request; refresh and retry.');
    await client.query('COMMIT');
    storeRevisions.set(cooperativeId, Number(rows[0].revision));
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

/** Clears all cooperative state. Used by tests; never call in production code. */
export function resetCooperativeStore(): void {
  store.cooperatives.clear();
  storeRevisions.clear();
  store.seq = 0;
}

function nextId(prefix: string): string {
  return `${prefix}-${randomUUID()}`;
}

function nowIso(): string {
  return new Date().toISOString();
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function round4(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}

function round7(value: number): number {
  return Math.round(value * 10_000_000) / 10_000_000;
}

function setEqualShareWeights(members: CooperativeMember[]): void {
  const baseWeight = Math.floor(10_000 / members.length);
  let remainder = 10_000 - baseWeight * members.length;
  for (const member of members) {
    const weight = baseWeight + (remainder > 0 ? 1 : 0);
    if (remainder > 0) remainder -= 1;
    member.shareWeightPercent = weight / 100;
  }
}

function requireValidWallet(walletAddress: string | undefined, userId: string): string {
  const wallet = walletAddress?.trim() ?? '';
  if (!wallet || !StrKey.isValidEd25519PublicKey(wallet)) {
    throw invalid(`Member ${userId} must have a valid Stellar wallet address`);
  }
  return wallet;
}

// ── Tier helpers ──────────────────────────────────────────────────────────────

/** Highest tier unlocked at `quantityTons`. */
export function getDiscountTier(quantityTons: number): DiscountTier {
  let match: DiscountTier = COOPERATIVE_DISCOUNT_TIERS[0];
  for (const tier of COOPERATIVE_DISCOUNT_TIERS) {
    if (quantityTons >= tier.minTons) match = tier;
  }
  return match;
}

/** Next tier above `quantityTons`, or null when already at the top tier. */
export function getNextDiscountTier(quantityTons: number): DiscountTier | null {
  for (const tier of COOPERATIVE_DISCOUNT_TIERS) {
    if (tier.minTons > quantityTons) return tier;
  }
  return null;
}

// ── Internal accessors ────────────────────────────────────────────────────────

function recomputeStatus(cooperative: Cooperative): void {
  if (cooperative.status === 'suspended') return;
  cooperative.status =
    cooperative.members.length >= cooperative.minMembersToBargain ? 'active' : 'forming';
}

function requireCooperative(cooperativeId: string): Cooperative {
  const cooperative = store.cooperatives.get(cooperativeId);
  if (!cooperative) throw notFound(`Cooperative ${cooperativeId} not found`);
  return cooperative;
}

function findMember(cooperative: Cooperative, memberId: string): CooperativeMember | undefined {
  return cooperative.members.find((member) => member.userId === memberId);
}

function isAdmin(cooperative: Cooperative, memberId: string): boolean {
  const role = findMember(cooperative, memberId)?.role;
  return role === 'founder' || role === 'admin';
}

function requireRound(cooperative: Cooperative, roundId: string): BargainingRound {
  const round = cooperative.bargainingRounds.find((candidate) => candidate.id === roundId);
  if (!round) throw notFound(`Bargaining round ${roundId} not found`);
  return round;
}

/** Marks in-flight rounds whose deadline has passed as expired. */
function refreshExpiredRounds(cooperative: Cooperative): void {
  const now = Date.now();
  for (const round of cooperative.bargainingRounds) {
    if (round.status !== 'open' && round.status !== 'offer_received') continue;
    if (Date.parse(round.deadline) < now) {
      round.status = 'expired';
      round.resolvedAt = nowIso();
      cooperative.updatedAt = round.resolvedAt;
    }
  }
}

function pooledQuantityTons(cooperative: Cooperative): number {
  return round2(cooperative.pooledProjects.reduce((sum, item) => sum + item.quantityTons, 0));
}

export function getQuorumRequired(cooperative: Cooperative): number {
  return Math.max(
    1,
    Math.ceil((cooperative.members.length * cooperative.bargainingQuorumPercent) / 100)
  );
}

// ── Bargaining term maths ─────────────────────────────────────────────────────

function buildTerms(
  cooperative: Cooperative,
  targetQuantityTons?: number
): CollectiveBargainingTerms {
  const pooled = pooledQuantityTons(cooperative);
  const pricedTotal = cooperative.pooledProjects.reduce(
    (sum, item) => sum + item.quantityTons * item.pricePerTon,
    0
  );
  const blendedPricePerTon = pooled > 0 ? round4(pricedTotal / pooled) : 0;

  const evaluatedQuantity =
    typeof targetQuantityTons === 'number' && targetQuantityTons > 0 ? targetQuantityTons : pooled;
  const tier = evaluatedQuantity > 0 ? getDiscountTier(evaluatedQuantity) : null;
  const discountPercent = tier ? tier.discountPercent : 0;

  const effectivePricePerTon = round2(blendedPricePerTon * (1 - discountPercent / 100));
  const estimatedTotal = round2(effectivePricePerTon * pooled);
  const listTotal = round2(blendedPricePerTon * pooled);
  const next = getNextDiscountTier(evaluatedQuantity);

  return {
    pooledQuantityTons: pooled,
    memberCount: cooperative.members.length,
    minMembersToBargain: cooperative.minMembersToBargain,
    meetsMemberMinimum: cooperative.members.length >= cooperative.minMembersToBargain,
    tier,
    discountPercent,
    blendedPricePerTon,
    effectivePricePerTon,
    estimatedTotal,
    estimatedSavings: round2(listTotal - estimatedTotal),
    missingTonsForNextTier: next ? round2(next.minTons - evaluatedQuantity) : null,
  };
}

/** Collective bargaining position for a cooperative (optionally a what-if target). */
export function computeCollectiveBargainingTerms(
  cooperativeId: string,
  targetQuantityTons?: number
): CollectiveBargainingTerms {
  const cooperative = requireCooperative(cooperativeId);
  refreshExpiredRounds(cooperative);
  return buildTerms(cooperative, targetQuantityTons);
}

// ── Cooperative formation & membership ────────────────────────────────────────

export function createCooperative(input: CreateCooperativeInput): Cooperative {
  const name = (input.name ?? '').trim();
  if (name.length < 3) throw invalid('Cooperative name must be at least 3 characters');

  const founderId = (input.founderId ?? '').trim();
  if (!founderId) throw invalid('founderId is required');
  if (input.walletAddress && !StrKey.isValidEd25519PublicKey(input.walletAddress.trim())) {
    throw invalid('walletAddress must be a valid Stellar public key');
  }

  const minMembers = input.minMembersToBargain ?? DEFAULT_MIN_MEMBERS_TO_BARGAIN;
  if (!Number.isInteger(minMembers) || minMembers < 2) {
    throw invalid('minMembersToBargain must be an integer of at least 2');
  }

  const quorum = input.bargainingQuorumPercent ?? DEFAULT_BARGAINING_QUORUM_PERCENT;
  if (typeof quorum !== 'number' || !Number.isFinite(quorum) || quorum <= 0 || quorum > 100) {
    throw invalid('bargainingQuorumPercent must be between 1 and 100');
  }

  const timestamp = nowIso();
  const founder: CooperativeMember = {
    userId: founderId,
    name: (input.founderName ?? founderId).trim() || founderId,
    role: 'founder',
    walletAddress: input.walletAddress,
    shareWeightPercent: 100,
    joinedAt: timestamp,
    contributedTons: 0,
  };

  const cooperative: Cooperative = {
    id: nextId('coop'),
    name,
    description: (input.description ?? '').trim(),
    region: (input.region ?? 'Unspecified').trim() || 'Unspecified',
    status: 'forming',
    founderId,
    members: [founder],
    payouts: [],
    pooledProjects: [],
    bargainingRounds: [],
    minMembersToBargain: minMembers,
    bargainingQuorumPercent: quorum,
    createdAt: timestamp,
    updatedAt: timestamp,
  };

  recomputeStatus(cooperative);
  store.cooperatives.set(cooperative.id, cooperative);
  return clone(cooperative);
}

export function getCooperative(cooperativeId: string): Cooperative {
  const cooperative = requireCooperative(cooperativeId);
  refreshExpiredRounds(cooperative);
  return clone(cooperative);
}

export function listCooperatives(filter: ListCooperativesFilter = {}): CooperativeSummary[] {
  const search = filter.search?.trim().toLowerCase();
  const region = filter.region?.trim().toLowerCase();

  return [...store.cooperatives.values()]
    .filter((cooperative) => {
      refreshExpiredRounds(cooperative);
      if (filter.status && cooperative.status !== filter.status) return false;
      if (region && cooperative.region.toLowerCase() !== region) return false;
      if (filter.memberId && !findMember(cooperative, filter.memberId)) return false;
      if (search) {
        const haystack =
          `${cooperative.name} ${cooperative.description} ${cooperative.region}`.toLowerCase();
        if (!haystack.includes(search)) return false;
      }
      return true;
    })
    .map(getCooperativeSummary)
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function getCooperativeSummary(cooperative: Cooperative): CooperativeSummary {
  const pooled = pooledQuantityTons(cooperative);
  return {
    id: cooperative.id,
    name: cooperative.name,
    description: cooperative.description,
    region: cooperative.region,
    status: cooperative.status,
    founderId: cooperative.founderId,
    memberCount: cooperative.members.length,
    minMembersToBargain: cooperative.minMembersToBargain,
    meetsMemberMinimum: cooperative.members.length >= cooperative.minMembersToBargain,
    pooledProjectCount: cooperative.pooledProjects.length,
    pooledQuantityTons: pooled,
    discountPercent: getDiscountTier(pooled).discountPercent,
    openBargainingRounds: cooperative.bargainingRounds.filter(
      (round) => round.status === 'open' || round.status === 'offer_received'
    ).length,
    createdAt: cooperative.createdAt,
    updatedAt: cooperative.updatedAt,
  };
}

export function addMember(
  cooperativeId: string,
  input: AddMemberInput,
  requesterId?: string
): Cooperative {
  const cooperative = requireCooperative(cooperativeId);
  if (requesterId && !isAdmin(cooperative, requesterId)) {
    throw forbidden('Only a cooperative admin can add members');
  }

  const userId = (input.userId ?? '').trim();
  if (!userId) throw invalid('userId is required');
  if (findMember(cooperative, userId)) {
    throw conflict(`User ${userId} is already a member of this cooperative`);
  }

  if (
    input.walletAddress !== undefined &&
    (typeof input.walletAddress !== 'string' ||
      !StrKey.isValidEd25519PublicKey(input.walletAddress.trim()))
  ) {
    throw invalid('walletAddress must be a valid Stellar public key');
  }

  cooperative.members.push({
    userId,
    name: (input.name ?? userId).trim() || userId,
    role: input.role === 'admin' ? 'admin' : 'member',
    walletAddress: input.walletAddress?.trim(),
    shareWeightPercent: 0,
    joinedAt: nowIso(),
    contributedTons: 0,
  });
  setEqualShareWeights(cooperative.members);

  recomputeStatus(cooperative);
  cooperative.updatedAt = nowIso();
  return clone(cooperative);
}

export function removeMember(
  cooperativeId: string,
  memberId: string,
  requesterId?: string
): Cooperative {
  const cooperative = requireCooperative(cooperativeId);
  if (requesterId && !isAdmin(cooperative, requesterId)) {
    throw forbidden('Only a cooperative admin can remove members');
  }
  const member = findMember(cooperative, memberId);
  if (!member) throw notFound(`Member ${memberId} not found in this cooperative`);
  if (member.role === 'founder')
    throw conflict('The founder cannot be removed from the cooperative');

  const contributed = cooperative.pooledProjects.filter((item) => item.contributedBy === memberId);
  if (contributed.length > 0) {
    throw conflict('Member has pooled contributions; remove those projects first');
  }

  cooperative.members = cooperative.members.filter((candidate) => candidate.userId !== memberId);
  setEqualShareWeights(cooperative.members);
  recomputeStatus(cooperative);
  cooperative.updatedAt = nowIso();
  return clone(cooperative);
}

/** Updates every member's payout weight in one operation to preserve a 100% split. */
export function setCooperativeMemberShares(
  cooperativeId: string,
  requesterId: string,
  shares: CooperativeMemberShareInput[]
): Cooperative {
  const cooperative = requireCooperative(cooperativeId);
  if (!isAdmin(cooperative, requesterId)) {
    throw forbidden('Only a cooperative admin can update payout shares');
  }
  if (!Array.isArray(shares) || shares.length !== cooperative.members.length) {
    throw invalid('Shares must include every cooperative member exactly once');
  }

  const byId = new Map<string, CooperativeMemberShareInput>();
  for (const share of shares) {
    if (!share || typeof share.userId !== 'string' || !share.userId || byId.has(share.userId)) {
      throw invalid('Shares must include each member exactly once');
    }
    if (share.walletAddress !== undefined && typeof share.walletAddress !== 'string') {
      throw invalid(`walletAddress for member ${share.userId} must be a string`);
    }
    const weightBps = Math.round(share.shareWeightPercent * 100);
    if (
      !Number.isFinite(share.shareWeightPercent) ||
      share.shareWeightPercent <= 0 ||
      share.shareWeightPercent > 100 ||
      Math.abs(weightBps / 100 - share.shareWeightPercent) > 0.00000001
    ) {
      throw invalid('Each share weight must be between 0.01 and 100 with at most 2 decimals');
    }
    byId.set(share.userId, share);
  }

  const totalBps = cooperative.members.reduce((sum, member) => {
    const share = byId.get(member.userId);
    if (!share) throw invalid(`Missing share weight for member ${member.userId}`);
    return sum + Math.round(share.shareWeightPercent * 100);
  }, 0);
  if (totalBps !== 10_000) throw invalid('Member share weights must sum to exactly 100%');

  const updatedMembers = cooperative.members.map((member) => {
    const share = byId.get(member.userId);
    if (!share) throw invalid(`Missing share weight for member ${member.userId}`);
    const walletAddress =
      share.walletAddress === undefined ? member.walletAddress : share.walletAddress.trim();
    return {
      ...member,
      walletAddress: requireValidWallet(walletAddress, member.userId),
      shareWeightPercent: share.shareWeightPercent,
    };
  });
  cooperative.members = updatedMembers;
  cooperative.updatedAt = nowIso();
  return clone(cooperative);
}

/** Records an incoming confirmed pool payout against the configured member shares. */
export function recordCooperativePayout(
  cooperativeId: string,
  input: RecordCooperativePayoutInput
): CooperativePayout {
  const cooperative = requireCooperative(cooperativeId);
  if (typeof input.requesterId !== 'string' || !input.requesterId.trim()) {
    throw invalid('requesterId is required');
  }
  if (!isAdmin(cooperative, input.requesterId)) {
    throw forbidden('Only a cooperative admin can record a pool payout');
  }
  if (!Number.isFinite(input.amount) || input.amount <= 0) {
    throw invalid('Payout amount must be greater than zero');
  }
  if (typeof input.assetCode !== 'string') throw invalid('A valid payout asset code is required');
  const assetCode = input.assetCode.trim();
  if (!assetCode || assetCode.length > 12) throw invalid('A valid payout asset code is required');
  if (typeof input.transactionHash !== 'string') {
    throw invalid('A valid Stellar transaction hash is required');
  }
  const transactionHash = input.transactionHash.trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/i.test(transactionHash)) {
    throw invalid('transactionHash must be a 64-character Stellar transaction hash');
  }
  if (cooperative.payouts.some((payout) => payout.transactionHash === transactionHash)) {
    throw conflict('This transaction has already been recorded');
  }

  const members = cooperative.members.map((member) => ({
    member,
    walletAddress: requireValidWallet(member.walletAddress, member.userId),
  }));
  const amount = round7(input.amount);
  if (amount <= 0) throw invalid('Payout amount must be at least 0.0000001');
  const payoutStroops = Math.round(amount * 10_000_000);
  if (!Number.isSafeInteger(payoutStroops)) {
    throw invalid('Payout amount exceeds the supported precision range');
  }
  let allocatedStroops = 0;
  const allocations = members.map(({ member, walletAddress }, index) => {
    const memberStroops =
      index === members.length - 1
        ? payoutStroops - allocatedStroops
        : Math.min(
            payoutStroops - allocatedStroops,
            Math.floor(payoutStroops * (Math.round(member.shareWeightPercent * 100) / 10_000))
          );
    allocatedStroops += memberStroops;
    return {
      userId: member.userId,
      walletAddress,
      shareWeightPercent: member.shareWeightPercent,
      amount: memberStroops / 10_000_000,
    };
  });

  const payout: CooperativePayout = {
    id: nextId('payout'),
    amount,
    assetCode,
    transactionHash,
    createdAt: nowIso(),
    allocations,
  };
  cooperative.payouts.push(payout);
  cooperative.updatedAt = payout.createdAt;
  return clone(payout);
}

// ── Project pooling ───────────────────────────────────────────────────────────

function pooledForProject(cooperative: Cooperative, projectId: string): number {
  return cooperative.pooledProjects
    .filter((item) => item.projectId === projectId)
    .reduce((sum, item) => sum + item.quantityTons, 0);
}

export interface CooperativeMarketplaceProject {
  id: string;
  name: string;
  type: ProjectType;
  pricePerTon: number;
  availableSupply: number;
  isOutOfStock: boolean;
  verificationStatus: VerificationStatus;
}

export interface CooperativeProjectQueryFilters {
  from?: string;
  to?: string;
  region?: string;
}

interface CooperativeProjectDbRow {
  project_id: string;
  project_name: string | null;
  project_type: string | null;
  project_location: string | null;
  price_per_ton: string | number | null;
  available_supply: string | number | null;
  verification_status: string | null;
}

function toFiniteNumber(value: string | number | null | undefined): number {
  if (value === null || value === undefined) return 0;
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

/**
 * Resolves a marketplace project and its available supply by aggregating
 * PostgreSQL tables (`indexed_transactions`, `corporate_offset_purchases`,
 * `retirement_receipts`, and `auctions`) via parameterized SQL.
 */
export async function loadMarketplaceProjectFromDb(
  projectId: string,
  filters: CooperativeProjectQueryFilters = {}
): Promise<CooperativeMarketplaceProject | null> {
  const normalizedId = projectId.trim();
  if (!normalizedId) return null;

  const pool = getPool();
  const normalizedRegion = filters.region?.trim() || null;

  const result = await pool.query<CooperativeProjectDbRow>(
    `WITH purchase_stats AS (
       SELECT project_id,
              COALESCE(SUM(quantity_tco2e), 0) AS purchased_tons,
              AVG(unit_price) AS avg_unit_price
       FROM corporate_offset_purchases
       WHERE project_id = $1
         AND ($2::timestamptz IS NULL OR purchase_date >= $2)
         AND ($3::timestamptz IS NULL OR purchase_date <= $3)
       GROUP BY project_id
     ),
     retirement_stats AS (
       SELECT project_id,
              MAX(project_name) AS project_name,
              MAX(project_type) AS project_type,
              MAX(project_location) AS project_location,
              COALESCE(SUM(credit_amount), 0) AS retired_tons
       FROM retirement_receipts
       WHERE project_id = $1
         AND ($2::timestamptz IS NULL OR created_at >= $2)
         AND ($3::timestamptz IS NULL OR created_at <= $3)
         AND ($4::text IS NULL OR project_location ILIKE '%' || $4 || '%')
       GROUP BY project_id
     ),
     tx_stats AS (
       SELECT $1::text AS project_id,
              COALESCE(SUM(amount), 0) AS minted_tons
       FROM indexed_transactions
       WHERE tx_type = 'token_mint'
         AND memo = $1
         AND ($2::timestamptz IS NULL OR created_at >= $2)
         AND ($3::timestamptz IS NULL OR created_at <= $3)
     ),
     auction_stats AS (
       SELECT project_id,
              MAX(project_type) AS project_type,
              MAX(region) AS region,
              COALESCE(SUM(quantity), 0) AS listed_tons,
              AVG(reserve_price) AS avg_reserve_price
       FROM auctions
       WHERE project_id = $1
         AND ($2::timestamptz IS NULL OR created_at >= $2)
         AND ($3::timestamptz IS NULL OR created_at <= $3)
         AND ($4::text IS NULL OR region ILIKE '%' || $4 || '%')
       GROUP BY project_id
     )
     SELECT $1::text AS project_id,
            COALESCE(r.project_name, $1::text) AS project_name,
            COALESCE(r.project_type, a.project_type, 'Reforestation') AS project_type,
            COALESCE(r.project_location, a.region) AS project_location,
            COALESCE(p.avg_unit_price, a.avg_reserve_price, 0) AS price_per_ton,
            GREATEST(
              0,
              COALESCE(t.minted_tons, 0) + COALESCE(a.listed_tons, 0)
                - COALESCE(p.purchased_tons, 0) - COALESCE(r.retired_tons, 0)
            ) AS available_supply,
            CASE
              WHEN r.project_id IS NOT NULL THEN 'Gold Standard'
              ELSE 'Verra (VCS)'
            END AS verification_status
     FROM tx_stats t
     LEFT JOIN purchase_stats p ON p.project_id = t.project_id
     LEFT JOIN retirement_stats r ON r.project_id = t.project_id
     LEFT JOIN auction_stats a ON a.project_id = t.project_id
     WHERE p.project_id IS NOT NULL
        OR r.project_id IS NOT NULL
        OR a.project_id IS NOT NULL
        OR t.minted_tons > 0`,
    [normalizedId, filters.from ?? null, filters.to ?? null, normalizedRegion]
  );

  const row = result.rows[0];
  if (!row) return null;

  const availableSupply = round4(toFiniteNumber(row.available_supply));
  return {
    id: row.project_id,
    name: row.project_name || row.project_id,
    type: (row.project_type || 'Reforestation') as ProjectType,
    pricePerTon: round2(toFiniteNumber(row.price_per_ton)),
    availableSupply,
    isOutOfStock: availableSupply <= 0,
    verificationStatus: (row.verification_status || 'Verra (VCS)') as VerificationStatus,
  };
}

export async function addPooledProject(
  cooperativeId: string,
  input: AddPooledProjectInput
): Promise<PooledProject> {
  const cooperative = requireCooperative(cooperativeId);

  const contributorId = (input.contributorId ?? '').trim();
  const contributor = findMember(cooperative, contributorId);
  if (!contributor) throw invalid('Only cooperative members can pool projects');

  const quantityTons = Number(input.quantityTons);
  if (!Number.isFinite(quantityTons) || quantityTons <= 0) {
    throw invalid('quantityTons must be greater than zero');
  }

  const project = await loadMarketplaceProjectFromDb(input.projectId);
  if (!project) throw invalid(`Project ${input.projectId} was not found in the marketplace`);
  if (project.isOutOfStock) throw invalid(`Project ${project.id} is out of stock`);

  const alreadyPooled = pooledForProject(cooperative, project.id);
  const remaining = round4(project.availableSupply - alreadyPooled);
  if (quantityTons > remaining) {
    throw invalid(
      `Only ${remaining} t of ${project.id} remain available to pool (requested ${quantityTons} t)`
    );
  }

  const entry: PooledProject = {
    id: nextId('pool'),
    projectId: project.id,
    projectName: project.name,
    projectType: project.type,
    contributedBy: contributorId,
    quantityTons: round4(quantityTons),
    pricePerTon: project.pricePerTon,
    verificationStatus: project.verificationStatus,
    contributedAt: nowIso(),
  };

  cooperative.pooledProjects.push(entry);
  contributor.contributedTons = round4(contributor.contributedTons + entry.quantityTons);
  cooperative.updatedAt = nowIso();
  return clone(entry);
}

export function removePooledProject(
  cooperativeId: string,
  pooledProjectId: string,
  requesterId?: string
): Cooperative {
  const cooperative = requireCooperative(cooperativeId);
  const entry = cooperative.pooledProjects.find((item) => item.id === pooledProjectId);
  if (!entry) throw notFound(`Pooled project ${pooledProjectId} not found`);

  if (requesterId && entry.contributedBy !== requesterId && !isAdmin(cooperative, requesterId)) {
    throw forbidden('Only the contributor or a cooperative admin can remove this pooled project');
  }

  cooperative.pooledProjects = cooperative.pooledProjects.filter(
    (item) => item.id !== pooledProjectId
  );
  const contributor = findMember(cooperative, entry.contributedBy);
  if (contributor) {
    contributor.contributedTons = round4(
      Math.max(0, contributor.contributedTons - entry.quantityTons)
    );
  }
  cooperative.updatedAt = nowIso();
  return clone(cooperative);
}

// ── Bargaining rounds ─────────────────────────────────────────────────────────

export function createBargainingRound(
  cooperativeId: string,
  input: CreateBargainingRoundInput = {}
): BargainingRound {
  const cooperative = requireCooperative(cooperativeId);
  refreshExpiredRounds(cooperative);

  const terms = buildTerms(cooperative);
  if (!terms.meetsMemberMinimum) {
    throw invalid(
      `A cooperative needs at least ${cooperative.minMembersToBargain} members to start bargaining`
    );
  }
  if (terms.pooledQuantityTons <= 0) {
    throw invalid('Pool at least one project before starting a bargaining round');
  }
  const inFlight = cooperative.bargainingRounds.find(
    (round) => round.status === 'open' || round.status === 'offer_received'
  );
  if (inFlight) throw conflict(`Bargaining round ${inFlight.id} is already in progress`);

  const target =
    input.targetQuantityTons === undefined
      ? terms.pooledQuantityTons
      : Number(input.targetQuantityTons);
  if (!Number.isFinite(target) || target <= 0) {
    throw invalid('targetQuantityTons must be greater than zero');
  }

  const defaultFloorPrice = buildTerms(cooperative, target).effectivePricePerTon;
  const floorPricePerTon =
    input.floorPricePerTon === undefined ? defaultFloorPrice : Number(input.floorPricePerTon);
  if (!Number.isFinite(floorPricePerTon) || floorPricePerTon <= 0) {
    throw invalid('floorPricePerTon must be greater than zero');
  }

  const deadlineHours = input.deadlineHours ?? DEFAULT_BARGAINING_DEADLINE_HOURS;
  if (!Number.isFinite(deadlineHours) || deadlineHours <= 0) {
    throw invalid('deadlineHours must be greater than zero');
  }

  const timestamp = nowIso();
  const round: BargainingRound = {
    id: nextId('round'),
    cooperativeId,
    targetQuantityTons: round2(target),
    floorPricePerTon: round2(floorPricePerTon),
    status: 'open',
    offer: null,
    votes: [],
    deadline: new Date(Date.now() + deadlineHours * 60 * 60 * 1_000).toISOString(),
    createdAt: timestamp,
    resolvedAt: null,
  };

  cooperative.bargainingRounds.push(round);
  cooperative.updatedAt = timestamp;
  return clone(round);
}

export function listBargainingRounds(cooperativeId: string): BargainingRound[] {
  const cooperative = requireCooperative(cooperativeId);
  refreshExpiredRounds(cooperative);
  return clone(cooperative.bargainingRounds);
}

export function submitBuyerOffer(
  cooperativeId: string,
  roundId: string,
  input: SubmitBuyerOfferInput
): BargainingRound {
  const cooperative = requireCooperative(cooperativeId);
  refreshExpiredRounds(cooperative);
  const round = requireRound(cooperative, roundId);

  if (round.status === 'expired') throw conflict('This bargaining round has expired');
  if (round.status === 'accepted' || round.status === 'rejected') {
    throw conflict('This bargaining round has already been resolved');
  }

  const buyerId = (input.buyerId ?? '').trim();
  if (!buyerId) throw invalid('buyerId is required');

  const pricePerTon = Number(input.pricePerTon);
  if (!Number.isFinite(pricePerTon) || pricePerTon <= 0) {
    throw invalid('pricePerTon must be greater than zero');
  }
  if (pricePerTon < round.floorPricePerTon) {
    throw invalid(`pricePerTon must meet the cooperative floor of ${round.floorPricePerTon}`);
  }

  const quantityTons = Number(input.quantityTons);
  if (!Number.isFinite(quantityTons) || quantityTons <= 0) {
    throw invalid('quantityTons must be greater than zero');
  }

  round.offer = {
    buyerId,
    buyerName: (input.buyerName ?? buyerId).trim() || buyerId,
    pricePerTon: round2(pricePerTon),
    quantityTons: round4(quantityTons),
    terms: input.terms?.trim() || undefined,
    submittedAt: nowIso(),
  };
  round.status = 'offer_received';
  // A revised offer invalidates any votes cast against the previous one.
  round.votes = [];
  cooperative.updatedAt = round.offer.submittedAt;
  return clone(round);
}

function resolveRound(cooperative: Cooperative, round: BargainingRound): void {
  const accepts = round.votes.filter((vote) => vote.vote === 'accept').length;
  const rejects = round.votes.filter((vote) => vote.vote === 'reject').length;
  round.status = accepts > rejects ? 'accepted' : 'rejected';
  round.resolvedAt = nowIso();
  cooperative.updatedAt = round.resolvedAt;
}

/**
 * Auto-resolves once every member has voted; a quorum short of full
 * participation can be closed early with `finalizeBargainingRound`.
 */
function resolveRoundIfComplete(cooperative: Cooperative, round: BargainingRound): void {
  if (round.status !== 'open' && round.status !== 'offer_received') return;
  if (round.votes.length < cooperative.members.length) return;
  resolveRound(cooperative, round);
}

export function voteOnOffer(
  cooperativeId: string,
  roundId: string,
  input: VoteOnOfferInput
): BargainingRound {
  const cooperative = requireCooperative(cooperativeId);
  refreshExpiredRounds(cooperative);
  const round = requireRound(cooperative, roundId);

  if (round.status === 'expired') throw conflict('This bargaining round has expired');
  if (round.status === 'accepted' || round.status === 'rejected') {
    throw conflict('This bargaining round has already been resolved');
  }
  if (!round.offer) throw conflict('There is no buyer offer to vote on yet');

  const memberId = (input.memberId ?? '').trim();
  if (!findMember(cooperative, memberId)) {
    throw invalid('Only cooperative members can vote on a buyer offer');
  }
  if (input.vote !== 'accept' && input.vote !== 'reject') {
    throw invalid("vote must be either 'accept' or 'reject'");
  }
  if (round.votes.some((vote) => vote.memberId === memberId)) {
    throw conflict('Member has already voted on this offer');
  }

  round.votes.push({ memberId, vote: input.vote, votedAt: nowIso() });
  resolveRoundIfComplete(cooperative, round);
  cooperative.updatedAt = nowIso();
  return clone(round);
}

export function finalizeBargainingRound(cooperativeId: string, roundId: string): BargainingRound {
  const cooperative = requireCooperative(cooperativeId);
  refreshExpiredRounds(cooperative);
  const round = requireRound(cooperative, roundId);

  if (round.status === 'expired') throw conflict('This bargaining round has expired');
  if (round.status === 'accepted' || round.status === 'rejected') return clone(round);
  if (!round.offer) throw conflict('There is no buyer offer to decide on yet');

  const required = getQuorumRequired(cooperative);
  if (round.votes.length < required) {
    throw conflict(`Quorum not reached: ${round.votes.length}/${required} member votes cast`);
  }

  resolveRound(cooperative, round);
  cooperative.updatedAt = nowIso();
  return clone(round);
}

/**
 * Marks a cooperative as active/forming after membership changes. Exposed so
 * integrations that mutate membership through another store stay consistent.
 */
export function recomputeCooperativeStatus(cooperativeId: string): CooperativeStatus {
  const cooperative = requireCooperative(cooperativeId);
  recomputeStatus(cooperative);
  cooperative.updatedAt = nowIso();
  return cooperative.status;
}
