/**
 * In-memory insurance book — Issue #2014
 *
 * Tracks the pool's unreserved balance, bound policies and documented loss
 * claims. Reserved amounts are derived from active policies, exactly like
 * `get_pool` in `contracts/carbon-insurance`, so a claim can only be paid from
 * funds that were ring-fenced when the policy was bound.
 */

import { getInsurablePlot } from './plots';
import { POLICY_TERM_DAYS, quotePremium, roundUsd, validateCoverageAmount } from './pricing';
import type {
  BindPolicyInput,
  ClaimEvidence,
  InsurancePlot,
  InsurancePolicy,
  InsurancePoolMetrics,
  LossClaim,
  LossClaimStatus,
  LossType,
  PremiumQuote,
  SubmitClaimInput,
} from './types';

const INITIAL_POOL_CAPITAL_USD = 2_000_000;
const MAX_POOL_FUNDING_USD = 100_000_000;
const MAX_EVIDENCE_FILES = 5;
const MIN_DESCRIPTION_LENGTH = 20;
const MAX_DESCRIPTION_LENGTH = 2_000;

const LOSS_TYPES: readonly LossType[] = [
  'drought',
  'fire',
  'flood',
  'pest',
  'verification_failure',
  'other',
];

const CLAIM_TRANSITIONS: Record<LossClaimStatus, readonly LossClaimStatus[]> = {
  submitted: ['under_review', 'rejected'],
  under_review: ['approved', 'rejected'],
  approved: ['paid'],
  paid: [],
  rejected: [],
};

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const STELLAR_ADDRESS_PATTERN = /^G[A-Z2-7]{55}$/;

interface InsuranceState {
  totalCapitalUsd: number;
  policies: Map<string, InsurancePolicy>;
  claims: Map<string, LossClaim>;
  nextPolicyId: number;
  nextClaimId: number;
}

const globalForInsurance = globalThis as unknown as {
  __carbonInsuranceState?: InsuranceState;
};

function createState(): InsuranceState {
  return {
    totalCapitalUsd: INITIAL_POOL_CAPITAL_USD,
    policies: new Map(),
    claims: new Map(),
    nextPolicyId: 1,
    nextClaimId: 1,
  };
}

function state(): InsuranceState {
  if (!globalForInsurance.__carbonInsuranceState) {
    globalForInsurance.__carbonInsuranceState = createState();
  }
  return globalForInsurance.__carbonInsuranceState;
}

/** Test helper — forget every policy, claim and pool top-up. */
export function resetInsuranceStore(): void {
  globalForInsurance.__carbonInsuranceState = createState();
}

export function normalizeHolder(holder: string): string {
  const normalized = holder.trim();
  if (!normalized) throw new Error('Policyholder is required.');
  if (normalized.length > 120) throw new Error('Policyholder must be 120 characters or fewer.');
  if (!EMAIL_PATTERN.test(normalized) && !STELLAR_ADDRESS_PATTERN.test(normalized)) {
    throw new Error('Enter a valid sponsor email or Stellar address.');
  }
  return normalized;
}

function requirePlot(plotId: string): InsurancePlot {
  const plot = getInsurablePlot(plotId);
  if (!plot) throw new Error('Plot is not available for insurance.');
  return plot;
}

function refreshExpiredPolicies(now: Date): void {
  for (const policy of state().policies.values()) {
    if (policy.status === 'active' && now.getTime() > new Date(policy.expiresAt).getTime()) {
      policy.status = 'expired';
    }
  }
}

function activePolicies(): InsurancePolicy[] {
  return [...state().policies.values()].filter((policy) => policy.status === 'active');
}

function claimList(): LossClaim[] {
  return [...state().claims.values()];
}

export function getPoolMetrics(now = new Date()): InsurancePoolMetrics {
  refreshExpiredPolicies(now);

  const policies = activePolicies();
  const reservedUsd = roundUsd(
    policies.reduce((total, policy) => total + policy.reservedAmountUsd, 0)
  );
  const outstandingCoverageUsd = roundUsd(
    policies.reduce((total, policy) => total + policy.coverageAmountUsd, 0)
  );
  const totalCapitalUsd = roundUsd(state().totalCapitalUsd);
  const availableUsd = roundUsd(totalCapitalUsd - reservedUsd);
  const utilizationRatio = totalCapitalUsd > 0 ? reservedUsd / totalCapitalUsd : 0;
  const reserveBackingRatio = reservedUsd > 0 ? totalCapitalUsd / reservedUsd : 1;
  const claims = claimList();

  return {
    totalCapitalUsd,
    reservedUsd,
    availableUsd,
    outstandingCoverageUsd,
    utilizationRatio: Number(utilizationRatio.toFixed(4)),
    reserveBackingRatio: Number(reserveBackingRatio.toFixed(4)),
    reserveBackingPercent: Number((reserveBackingRatio * 100).toFixed(1)),
    activePolicies: policies.length,
    openClaims: claims.filter(
      (claim) =>
        claim.status === 'submitted' ||
        claim.status === 'under_review' ||
        claim.status === 'approved'
    ).length,
    paidClaims: claims.filter((claim) => claim.status === 'paid').length,
    healthy: totalCapitalUsd > 0 && totalCapitalUsd >= reservedUsd,
    updatedAt: now.toISOString(),
  };
}

export function fundPool(amountUsd: number, now = new Date()): InsurancePoolMetrics {
  if (!Number.isFinite(amountUsd) || amountUsd <= 0) {
    throw new Error('Funding amount must be greater than zero.');
  }
  if (amountUsd > MAX_POOL_FUNDING_USD) {
    throw new Error(`Funding amount cannot exceed $${MAX_POOL_FUNDING_USD.toLocaleString()}.`);
  }
  state().totalCapitalUsd = roundUsd(state().totalCapitalUsd + amountUsd);
  return getPoolMetrics(now);
}

export function quoteForPlot(
  plotId: string,
  coverageAmountUsd: number,
  now = new Date()
): PremiumQuote {
  const plot = requirePlot(plotId);
  const pool = getPoolMetrics(now);
  return quotePremium(plot, coverageAmountUsd, {
    availableReserveUsd: pool.availableUsd,
    now,
  });
}

export function bindPolicy(input: BindPolicyInput): InsurancePolicy {
  const now = input.now ?? new Date();
  const holder = normalizeHolder(input.holder);
  const plot = requirePlot(input.plotId);
  const coverageError = validateCoverageAmount(plot, input.coverageAmountUsd);
  if (coverageError) throw new Error(coverageError);

  const duplicate = activePolicies().find(
    (policy) => policy.holder === holder && policy.plotId === plot.id
  );
  if (duplicate) throw new Error('An active policy already covers this plot.');

  const quote = quoteForPlot(plot.id, input.coverageAmountUsd, now);
  if (!quote.canBind) {
    const shortfall = roundUsd(quote.reserveRequiredUsd - quote.availableReserveUsd);
    throw new Error(
      `The pool reserve is short by $${shortfall.toLocaleString()}. Try a lower coverage amount.`
    );
  }

  const policy: InsurancePolicy = {
    id: `POL-${String(state().nextPolicyId).padStart(6, '0')}`,
    plotId: plot.id,
    plotName: plot.name,
    holder,
    coverageAmountUsd: quote.coverageAmountUsd,
    premiumPaidUsd: quote.premiumAmountUsd,
    guaranteedPayoutUsd: quote.guaranteedPayoutUsd,
    reservedAmountUsd: quote.reserveRequiredUsd,
    status: 'active',
    purchasedAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + POLICY_TERM_DAYS * 24 * 60 * 60 * 1_000).toISOString(),
  };

  state().nextPolicyId += 1;
  state().policies.set(policy.id, policy);
  // The premium joins the pool, matching the token transfer in the contract.
  state().totalCapitalUsd = roundUsd(state().totalCapitalUsd + policy.premiumPaidUsd);
  return policy;
}

export function getPolicy(policyId: string, now = new Date()): InsurancePolicy | null {
  refreshExpiredPolicies(now);
  return state().policies.get(policyId) ?? null;
}

export function listPolicies(holder?: string, now = new Date()): InsurancePolicy[] {
  refreshExpiredPolicies(now);
  const normalized = holder?.trim();
  return [...state().policies.values()]
    .filter((policy) => !normalized || policy.holder === normalized)
    .sort((a, b) => b.purchasedAt.localeCompare(a.purchasedAt));
}

function parseIncidentDate(value: string): Date {
  const trimmed = value.trim();
  if (!trimmed) throw new Error('Incident date is required.');
  const parsed = /^\d{4}-\d{2}-\d{2}$/.test(trimmed)
    ? new Date(`${trimmed}T00:00:00.000Z`)
    : new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) throw new Error('Incident date must be a valid date.');
  return parsed;
}

function validateEvidence(evidence: SubmitClaimInput['evidence'], now: Date): ClaimEvidence[] {
  if (!Array.isArray(evidence) || evidence.length === 0) {
    throw new Error('Attach at least one supporting document to the claim.');
  }
  if (evidence.length > MAX_EVIDENCE_FILES) {
    throw new Error(`A claim can include at most ${MAX_EVIDENCE_FILES} documents.`);
  }

  return evidence.map((document, index) => {
    const fileName = document.fileName?.trim();
    const fileUrl = document.fileUrl?.trim();
    if (!fileName) throw new Error(`Document ${index + 1} needs a file name.`);
    if (fileName.length > 200) {
      throw new Error(`Document ${index + 1} file name must be 200 characters or fewer.`);
    }
    if (!fileUrl) throw new Error(`Document ${index + 1} needs a file URL.`);

    let url: URL;
    try {
      url = new URL(fileUrl);
    } catch {
      throw new Error(`Document ${index + 1} must use a valid https, http or ipfs URL.`);
    }
    if (!['https:', 'http:', 'ipfs:'].includes(url.protocol)) {
      throw new Error(`Document ${index + 1} must use a valid https, http or ipfs URL.`);
    }

    return {
      id: `EV-${index + 1}`,
      fileName,
      fileUrl,
      description: document.description?.trim() || undefined,
      uploadedAt: now.toISOString(),
    };
  });
}

export function submitClaim(input: SubmitClaimInput): LossClaim {
  const now = input.now ?? new Date();
  const holder = normalizeHolder(input.holder);
  const policy = getPolicy(input.policyId, now);
  if (!policy) throw new Error('Policy not found.');
  if (policy.holder !== holder) throw new Error('Only the policyholder can file a claim.');
  if (policy.status !== 'active') throw new Error('The policy is not active.');
  if (now.getTime() > new Date(policy.expiresAt).getTime()) {
    throw new Error('The policy term has expired.');
  }

  if (!LOSS_TYPES.includes(input.lossType)) {
    throw new Error('Select a valid loss type.');
  }

  const incidentDate = parseIncidentDate(input.incidentDate);
  if (incidentDate.getTime() > now.getTime()) {
    throw new Error('Incident date cannot be in the future.');
  }
  if (incidentDate.getTime() < new Date(policy.purchasedAt).getTime()) {
    throw new Error('Incident date cannot be before the policy was purchased.');
  }

  const description = input.description?.trim() ?? '';
  if (description.length < MIN_DESCRIPTION_LENGTH) {
    throw new Error(`Describe the loss in at least ${MIN_DESCRIPTION_LENGTH} characters.`);
  }
  if (description.length > MAX_DESCRIPTION_LENGTH) {
    throw new Error(`Description must be ${MAX_DESCRIPTION_LENGTH} characters or fewer.`);
  }

  const openClaim = claimList().find(
    (claim) =>
      claim.policyId === policy.id &&
      (claim.status === 'submitted' ||
        claim.status === 'under_review' ||
        claim.status === 'approved')
  );
  if (openClaim) throw new Error('An open claim already exists for this policy.');

  const claimId = `CLM-${String(state().nextClaimId).padStart(6, '0')}`;
  const evidence = validateEvidence(input.evidence, now).map((document) => ({
    ...document,
    id: `${claimId}-DOC-${document.id.slice(-1)}`,
  }));

  const claim: LossClaim = {
    id: claimId,
    policyId: policy.id,
    holder,
    plotId: policy.plotId,
    plotName: policy.plotName,
    lossType: input.lossType,
    incidentDate: incidentDate.toISOString().slice(0, 10),
    description,
    evidence,
    status: 'submitted',
    payoutAmountUsd: 0,
    submittedAt: now.toISOString(),
    updatedAt: now.toISOString(),
  };

  state().nextClaimId += 1;
  state().claims.set(claim.id, claim);
  return claim;
}

export function getClaim(claimId: string): LossClaim | null {
  return state().claims.get(claimId) ?? null;
}

export function listClaims(filter: { holder?: string; policyId?: string } = {}): LossClaim[] {
  const holder = filter.holder?.trim();
  return claimList()
    .filter((claim) => !holder || claim.holder === holder)
    .filter((claim) => !filter.policyId || claim.policyId === filter.policyId)
    .sort((a, b) => b.submittedAt.localeCompare(a.submittedAt));
}

export function updateClaimStatus(
  claimId: string,
  status: LossClaimStatus,
  options: { reviewerNote?: string; now?: Date } = {}
): LossClaim {
  const now = options.now ?? new Date();
  const claim = state().claims.get(claimId);
  if (!claim) throw new Error('Claim not found.');
  if (!CLAIM_TRANSITIONS[claim.status].includes(status)) {
    throw new Error(`Cannot move a claim from ${claim.status} to ${status}.`);
  }

  if (status === 'paid') {
    const policy = getPolicy(claim.policyId, now);
    if (!policy) throw new Error('Policy not found.');
    if (policy.status !== 'active') throw new Error('The policy is not active.');
    const payout = policy.guaranteedPayoutUsd;
    if (state().totalCapitalUsd < payout) {
      throw new Error('The pool does not hold enough capital for this payout.');
    }
    state().totalCapitalUsd = roundUsd(state().totalCapitalUsd - payout);
    policy.status = 'claimed';
    claim.payoutAmountUsd = payout;
    claim.paidAt = now.toISOString();
  }

  claim.status = status;
  claim.updatedAt = now.toISOString();
  if (options.reviewerNote?.trim()) claim.reviewerNote = options.reviewerNote.trim();
  return claim;
}
