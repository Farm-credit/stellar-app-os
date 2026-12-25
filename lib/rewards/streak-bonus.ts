import crypto from 'crypto';
import {
  readBonusPoolBalance,
  readFarmerBonusPoolSnapshot,
  submitBonusPoolClaim,
  type FarmerBonusPoolSnapshot,
} from '@/lib/stellar/bonus-pool-client';

export const STELLAR_ADDRESS_PATTERN = /^G[A-Z2-7]{55}$/;

export interface StreakBonusTier {
  months: number;
  label: string;
  rewardXlm: number;
  rewardCarbon: number;
}

export const STREAK_BONUS_TIERS: StreakBonusTier[] = [
  { months: 3, label: 'Seedling Streak', rewardXlm: 5, rewardCarbon: 10 },
  { months: 6, label: 'Sapling Streak', rewardXlm: 15, rewardCarbon: 30 },
  { months: 12, label: 'Canopy Streak', rewardXlm: 40, rewardCarbon: 80 },
];

export const MIN_STREAK_BONUS_MONTHS = STREAK_BONUS_TIERS[0].months;

export const DEFAULT_BONUS_POOL_XLM = 2500;
export const DEFAULT_BONUS_POOL_CARBON = 10_000;

export type StreakBonusReasonCode =
  | 'ELIGIBLE'
  | 'NO_VERIFIED_CHECKINS'
  | 'STREAK_TOO_SHORT'
  | 'ALREADY_CLAIMED';

export type ClaimSettlementMode = 'local' | 'onchain';

export interface StreakBonusClaim {
  id: string;
  stellarAddress: string;
  epoch: string;
  period: number;
  tierMonths: number;
  rewardXlm: number;
  rewardCarbon: number;
  txHash: string;
  contractId: string | null;
  contractMethod: string;
  settlementMode: ClaimSettlementMode;
  claimedAt: string;
}

export interface StreakBonusEpoch {
  id: string;
  period: number;
  year: number;
  quarter: number;
  label: string;
  status: 'open';
}

export interface StreakBonusClaimable {
  eligible: boolean;
  reasonCode: StreakBonusReasonCode;
  reason: string;
  amountXlm: number;
  amountCarbon: number;
  poolBalanceXlm: number;
  poolBalanceCarbon: number;
  farmerPoolBalanceXlm?: number | null;
  farmerQuarter?: number | null;
  farmerPayoutXlm?: number;
  alreadyClaimed: boolean;
  claimedAt: string | null;
  claimTxHash: string | null;
  claimedAmount: { xlm: number; carbon: number } | null;
}

export interface StreakBonusSummary {
  farmerAddress: string;
  activeStreak: number;
  longestStreak: number;
  streakUnit: 'months';
  verifiedMonths: string[];
  currentTier: StreakBonusTier | null;
  nextBonusTier: StreakBonusTier | null;
  epoch: StreakBonusEpoch;
  claimable: StreakBonusClaimable;
  recentClaims: StreakBonusClaim[];
  canClaim: boolean;
  farmerBonusPool?: FarmerBonusPoolSnapshot | null;
}

export class StreakBonusError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, message: string, status = 400) {
    super(message);
    this.name = 'StreakBonusError';
    this.code = code;
    this.status = status;
  }
}

// ── Pure streak & tier helpers ──────────────────────────────────────────────

function monthKey(year: number, monthIndex: number): string {
  const normalizedYear = year + Math.floor(monthIndex / 12);
  const normalizedMonth = ((monthIndex % 12) + 12) % 12;
  return `${normalizedYear}-${String(normalizedMonth + 1).padStart(2, '0')}`;
}

function monthIndex(month: string): number {
  const [yearStr, monthStr] = month.split('-');
  return Number(yearStr) * 12 + (Number(monthStr) - 1);
}

export function currentEpoch(now: Date = new Date()): StreakBonusEpoch {
  const year = now.getUTCFullYear();
  const quarter = Math.floor(now.getUTCMonth() / 3) + 1;
  return {
    id: `${year}-Q${quarter}`,
    period: year * 10 + quarter,
    year,
    quarter,
    label: `Q${quarter} ${year}`,
    status: 'open',
  };
}

/**
 * Computes the active and longest streak of verified consecutive monthly
 * check-ins. The streak stays active if the latest verified month is the
 * current month or the immediately preceding month (current month may still be
 * awaiting verification).
 */
export function computeCheckInStreak(
  verifiedMonths: string[],
  now: Date = new Date()
): { activeStreak: number; longestStreak: number; normalizedMonths: string[] } {
  const normalized = [...new Set(verifiedMonths.filter((m) => /^\d{4}-\d{2}$/.test(m)))].sort();
  if (normalized.length === 0) {
    return { activeStreak: 0, longestStreak: 0, normalizedMonths: [] };
  }

  let longest = 1;
  let run = 1;
  for (let i = 1; i < normalized.length; i++) {
    if (monthIndex(normalized[i]) === monthIndex(normalized[i - 1]) + 1) {
      run += 1;
      longest = Math.max(longest, run);
    } else {
      run = 1;
    }
  }

  const latest = normalized[normalized.length - 1];
  const currentMonth = monthKey(now.getUTCFullYear(), now.getUTCMonth());
  const previousMonth = monthKey(now.getUTCFullYear(), now.getUTCMonth() - 1);

  let activeStreak = 0;
  if (latest === currentMonth || latest === previousMonth) {
    activeStreak = 1;
    for (let i = normalized.length - 1; i > 0; i--) {
      if (monthIndex(normalized[i]) === monthIndex(normalized[i - 1]) + 1) {
        activeStreak += 1;
      } else {
        break;
      }
    }
  }

  return { activeStreak, longestStreak: longest, normalizedMonths: normalized };
}

export function getCurrentBonusTier(activeStreak: number): StreakBonusTier | null {
  let current: StreakBonusTier | null = null;
  for (const tier of STREAK_BONUS_TIERS) {
    if (activeStreak >= tier.months) current = tier;
  }
  return current;
}

export function getNextBonusTier(activeStreak: number): StreakBonusTier | null {
  return STREAK_BONUS_TIERS.find((tier) => tier.months > activeStreak) ?? null;
}

export function getClaimButtonState(summary: StreakBonusSummary): {
  disabled: boolean;
  label: string;
  reason: string;
} {
  if (summary.canClaim) {
    return {
      disabled: false,
      label: `Claim ${summary.claimable.amountXlm} XLM + ${summary.claimable.amountCarbon} CARBON`,
      reason: summary.claimable.reason,
    };
  }
  if (summary.claimable.alreadyClaimed) {
    return {
      disabled: true,
      label: `Already claimed for ${summary.epoch.label}`,
      reason: summary.claimable.reason,
    };
  }
  return {
    disabled: true,
    label:
      summary.verifiedMonths.length === 0
        ? 'No verified check-ins yet'
        : `Complete ${MIN_STREAK_BONUS_MONTHS}-month streak to claim`,
    reason: summary.claimable.reason,
  };
}

// ── Claim persistence (Postgres + in-memory fallback) ───────────────────────

interface ClaimRow {
  id: string;
  stellar_address: string;
  epoch: string;
  period: number;
  tier_months: number;
  reward_xlm: string | number;
  reward_carbon: string | number;
  tx_hash: string;
  contract_id: string | null;
  contract_method: string;
  settlement_mode: ClaimSettlementMode;
  claimed_at: Date | string;
}

function rowToClaim(row: ClaimRow): StreakBonusClaim {
  return {
    id: row.id,
    stellarAddress: row.stellar_address,
    epoch: row.epoch,
    period: Number(row.period),
    tierMonths: Number(row.tier_months),
    rewardXlm: Number(row.reward_xlm),
    rewardCarbon: Number(row.reward_carbon),
    txHash: row.tx_hash,
    contractId: row.contract_id,
    contractMethod: row.contract_method,
    settlementMode: row.settlement_mode,
    claimedAt:
      row.claimed_at instanceof Date
        ? row.claimed_at.toISOString()
        : new Date(row.claimed_at).toISOString(),
  };
}

const DEMO_FARMER_ADDRESS =
  'GA7GX3BXQ3KSOBAMZ5CQ7J7Q6JYJ7G7Y6X5Y5V5W5U5T5S5R5Q5P5O5N';

let memoryMonths = new Map<string, string[]>();
let memoryClaims: StreakBonusClaim[] = [];

function buildDemoMonths(now = new Date()): string[] {
  const months: string[] = [];
  for (let i = 1; i <= 5; i++) {
    months.push(monthKey(now.getUTCFullYear(), now.getUTCMonth() - i));
  }
  return months;
}

export function resetInMemoryStreakBonusStore(seed = true): void {
  memoryMonths = new Map();
  memoryClaims = [];
  if (seed) {
    memoryMonths.set(DEMO_FARMER_ADDRESS, buildDemoMonths());
  }
}

export function setInMemoryVerifiedMonths(address: string, months: string[]): void {
  memoryMonths.set(address, [...months]);
}

resetInMemoryStreakBonusStore(true);

async function getDbPoolOrNull() {
  if (!process.env.DATABASE_URL) return null;
  try {
    const { getPool } = await import('@/lib/db/client');
    return getPool();
  } catch {
    return null;
  }
}

export async function getVerifiedCheckInMonths(address: string): Promise<string[]> {
  const pool = await getDbPoolOrNull();
  if (pool) {
    try {
      const result = await pool.query<{ month: string }>(
        `SELECT DISTINCT to_char(c.checkin_month, 'YYYY-MM') AS month
           FROM tree_monthly_checkins c
           LEFT JOIN trees t ON t.id::text = c.tree_id
           LEFT JOIN planters p ON p.id = t.planter_id
          WHERE c.verification_status = 'verified'
            AND (p.stellar_address = $1 OR c.submitted_by = $1)
          ORDER BY month ASC`,
        [address]
      );
      if (result.rows.length > 0) return result.rows.map((r) => r.month);
      // fall through to in-memory seed only when DB has no rows and dev data exists
      return memoryMonths.get(address) ?? [];
    } catch {
      // fall through to memory
    }
  }
  return memoryMonths.get(address) ?? [];
}

export async function listStreakBonusClaims(
  address: string,
  limit = 10
): Promise<StreakBonusClaim[]> {
  const pool = await getDbPoolOrNull();
  if (pool) {
    try {
      const result = await pool.query<ClaimRow>(
        `SELECT * FROM farmer_streak_bonus_claims
          WHERE stellar_address = $1
          ORDER BY claimed_at DESC
          LIMIT $2`,
        [address, limit]
      );
      if (result.rows.length > 0) return result.rows.map(rowToClaim);
    } catch {
      // fall through to memory
    }
  }
  return memoryClaims
    .filter((c) => c.stellarAddress === address)
    .sort((a, b) => b.claimedAt.localeCompare(a.claimedAt))
    .slice(0, limit);
}

async function getClaimForEpoch(
  address: string,
  epochId: string
): Promise<StreakBonusClaim | null> {
  const claims = await listStreakBonusClaims(address, 50);
  return claims.find((c) => c.epoch === epochId) ?? null;
}

async function saveClaim(claim: StreakBonusClaim): Promise<void> {
  const pool = await getDbPoolOrNull();
  if (pool) {
    try {
      await pool.query(
        `INSERT INTO farmer_streak_bonus_claims
           (id, stellar_address, epoch, period, tier_months, reward_xlm, reward_carbon,
            tx_hash, contract_id, contract_method, settlement_mode, claimed_at, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $12)`,
        [
          claim.id,
          claim.stellarAddress,
          claim.epoch,
          claim.period,
          claim.tierMonths,
          claim.rewardXlm,
          claim.rewardCarbon,
          claim.txHash,
          claim.contractId,
          claim.contractMethod,
          claim.settlementMode,
          claim.claimedAt,
        ]
      );
      return;
    } catch (error: unknown) {
      if (
        typeof error === 'object' &&
        error !== null &&
        'code' in error &&
        (error as { code?: string }).code === '23505'
      ) {
        throw new StreakBonusError(
          'ALREADY_CLAIMED',
          `Bonus rewards for ${claim.epoch} have already been claimed`,
          409
        );
      }
      // fall through to memory when table is unavailable
    }
  }

  if (memoryClaims.some((c) => c.stellarAddress === claim.stellarAddress && c.epoch === claim.epoch)) {
    throw new StreakBonusError(
      'ALREADY_CLAIMED',
      `Bonus rewards for ${claim.epoch} have already been claimed`,
      409
    );
  }
  memoryClaims.push(claim);
}

function localPoolBalance(totalClaimedXlm: number, totalClaimedCarbon: number) {
  return {
    xlm: Math.max(0, Number((DEFAULT_BONUS_POOL_XLM - totalClaimedXlm).toFixed(2))),
    carbon: Math.max(0, Number((DEFAULT_BONUS_POOL_CARBON - totalClaimedCarbon).toFixed(2))),
  };
}

export async function getStreakBonusSummary(
  address: string,
  now: Date = new Date()
): Promise<StreakBonusSummary> {
  const farmerSnapshotPromise =
    typeof readFarmerBonusPoolSnapshot === 'function'
      ? readFarmerBonusPoolSnapshot(address)
      : Promise.resolve(null);
  const [verifiedMonths, claims, onChainBalance, farmerBonusPool] = await Promise.all([
    getVerifiedCheckInMonths(address),
    listStreakBonusClaims(address, 20),
    readBonusPoolBalance(),
    farmerSnapshotPromise,
  ]);

  const { activeStreak, longestStreak, normalizedMonths } = computeCheckInStreak(
    verifiedMonths,
    now
  );
  const epoch = currentEpoch(now);
  const currentTier = getCurrentBonusTier(activeStreak);
  const nextBonusTier = getNextBonusTier(activeStreak);
  const existingClaim = claims.find((c) => c.epoch === epoch.id) ?? null;

  const allClaimsXlm = claims.reduce((sum, c) => sum + c.rewardXlm, 0);
  const allClaimsCarbon = claims.reduce((sum, c) => sum + c.rewardCarbon, 0);
  const fallbackPool = localPoolBalance(allClaimsXlm, allClaimsCarbon);
  const poolBalanceXlm =
    onChainBalance ?? farmerBonusPool?.quarterPoolXlm ?? fallbackPool.xlm;
  const poolBalanceCarbon = fallbackPool.carbon;

  let reasonCode: StreakBonusReasonCode = 'ELIGIBLE';
  let reason = `Eligible to claim ${currentTier?.rewardXlm ?? 0} XLM + ${currentTier?.rewardCarbon ?? 0} CARBON for ${epoch.label}.`;

  if (normalizedMonths.length === 0) {
    reasonCode = 'NO_VERIFIED_CHECKINS';
    reason = 'Complete verified monthly survival check-ins to start building a streak.';
  } else if (!currentTier) {
    reasonCode = 'STREAK_TOO_SHORT';
    const remaining = MIN_STREAK_BONUS_MONTHS - activeStreak;
    reason =
      activeStreak === 0
        ? `Your last verified check-in is outside the active streak window. Complete ${MIN_STREAK_BONUS_MONTHS} consecutive months to unlock rewards.`
        : `Complete ${remaining} more consecutive verified month${remaining === 1 ? '' : 's'} to reach the ${MIN_STREAK_BONUS_MONTHS}-month bonus tier.`;
  } else if (existingClaim) {
    reasonCode = 'ALREADY_CLAIMED';
    reason = `Bonus rewards for ${epoch.label} were already claimed on ${new Date(existingClaim.claimedAt).toLocaleDateString('en-US', { timeZone: 'UTC' })}.`;
  }

  const eligible = reasonCode === 'ELIGIBLE';
  const claimableXlm = eligible && currentTier ? currentTier.rewardXlm : 0;
  const claimableCarbon = eligible && currentTier ? currentTier.rewardCarbon : 0;

  return {
    farmerAddress: address,
    activeStreak,
    longestStreak,
    streakUnit: 'months',
    verifiedMonths: normalizedMonths,
    currentTier,
    nextBonusTier,
    epoch,
    claimable: {
      eligible,
      reasonCode,
      reason,
      amountXlm: claimableXlm,
      amountCarbon: claimableCarbon,
      poolBalanceXlm,
      poolBalanceCarbon,
      farmerPoolBalanceXlm: farmerBonusPool?.quarterPoolXlm ?? null,
      farmerQuarter: farmerBonusPool?.currentQuarter ?? null,
      farmerPayoutXlm: farmerBonusPool?.farmerPayoutXlm ?? 0,
      alreadyClaimed: Boolean(existingClaim),
      claimedAt: existingClaim?.claimedAt ?? null,
      claimTxHash: existingClaim?.txHash ?? null,
      claimedAmount: existingClaim
        ? { xlm: existingClaim.rewardXlm, carbon: existingClaim.rewardCarbon }
        : null,
    },
    recentClaims: claims,
    canClaim: eligible,
    farmerBonusPool,
  };
}

export async function claimStreakBonus(
  address: string,
  now: Date = new Date()
): Promise<{ summary: StreakBonusSummary; claim: StreakBonusClaim }> {
  const summary = await getStreakBonusSummary(address, now);
  if (!summary.canClaim || !summary.currentTier) {
    if (summary.claimable.alreadyClaimed) {
      throw new StreakBonusError(
        'ALREADY_CLAIMED',
        `Bonus rewards for ${summary.epoch.label} have already been claimed`,
        409
      );
    }
    throw new StreakBonusError(
      summary.claimable.reasonCode === 'NO_VERIFIED_CHECKINS'
        ? 'NO_VERIFIED_CHECKINS'
        : 'STREAK_TOO_SHORT',
      summary.claimable.reason,
      409
    );
  }

  const onChain = await submitBonusPoolClaim(address, summary.epoch.period);
  const txHash =
    onChain?.transactionHash ??
    crypto
      .createHash('sha256')
      .update(`${address}:${summary.epoch.id}:${summary.currentTier.months}:${now.toISOString()}`)
      .digest('hex');

  const claim: StreakBonusClaim = {
    id: `sbc_${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`,
    stellarAddress: address,
    epoch: summary.epoch.id,
    period: summary.epoch.period,
    tierMonths: summary.currentTier.months,
    rewardXlm: summary.currentTier.rewardXlm,
    rewardCarbon: summary.currentTier.rewardCarbon,
    txHash,
    contractId: onChain?.contractId ?? null,
    contractMethod: onChain?.method ?? 'claim',
    settlementMode: onChain ? 'onchain' : 'local',
    claimedAt: now.toISOString(),
  };

  await saveClaim(claim);
  const updated = await getStreakBonusSummary(address, now);
  return { summary: updated, claim };
}

export { getClaimForEpoch };
