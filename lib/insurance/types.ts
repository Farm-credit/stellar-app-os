/**
 * Carbon insurance domain types — Issue #2014
 *
 * The portal mirrors the guarantees enforced by `contracts/carbon-insurance`:
 * a 5% premium and an 80% payout guaranteed by pool funds reserved at bind
 * time. Policy and claim records add the workflow metadata the contract keeps
 * on-chain (status, evidence and payout tracking).
 */

export type PlotRiskRating = 'Low' | 'Medium' | 'High';

export type InsurancePlotStatus = 'active' | 'inactive';

/** An active reforestation plot a sponsor can insure. */
export interface InsurancePlot {
  id: string;
  /** Marketplace project the plot belongs to. */
  projectId: string;
  name: string;
  region: string;
  country: string;
  areaHectares: number;
  treeCount: number;
  species: string;
  /** ISO-8601 date the plot was planted. */
  plantedAt: string;
  verificationStatus: string;
  riskRating: PlotRiskRating;
  /** Underwriting value of the standing trees and future carbon revenue, USD. */
  insurableValueUsd: number;
  status: InsurancePlotStatus;
}

/** Premium and reserve figures for one coverage request. */
export interface PremiumQuote {
  plotId: string;
  plotName: string;
  coverageAmountUsd: number;
  /** Premium rate in basis points (500 = 5%). */
  premiumBps: number;
  premiumAmountUsd: number;
  /** Guaranteed payout rate in basis points (8000 = 80%). */
  guaranteedPayoutBps: number;
  guaranteedPayoutUsd: number;
  /** Pool funds that must be ring-fenced to bind the policy. */
  reserveRequiredUsd: number;
  /** Maximum coverage the underwriter will accept for the plot. */
  maxCoverageUsd: number;
  availableReserveUsd: number;
  canBind: boolean;
  termDays: number;
  quotedAt: string;
  expiresAt: string;
}

export type InsurancePolicyStatus = 'active' | 'claimed' | 'settled' | 'expired';

/** A bound policy for one plot and one sponsor/policyholder. */
export interface InsurancePolicy {
  id: string;
  plotId: string;
  plotName: string;
  holder: string;
  coverageAmountUsd: number;
  premiumPaidUsd: number;
  guaranteedPayoutUsd: number;
  reservedAmountUsd: number;
  status: InsurancePolicyStatus;
  purchasedAt: string;
  expiresAt: string;
}

export type LossClaimStatus = 'submitted' | 'under_review' | 'approved' | 'paid' | 'rejected';

export type LossType = 'drought' | 'fire' | 'flood' | 'pest' | 'verification_failure' | 'other';

/** A document attached to a loss claim. */
export interface ClaimEvidence {
  id: string;
  fileName: string;
  fileUrl: string;
  /** Optional description of what the document proves. */
  description?: string;
  uploadedAt: string;
}

/** A documented loss claim filed against an active policy. */
export interface LossClaim {
  id: string;
  policyId: string;
  holder: string;
  plotId: string;
  plotName: string;
  lossType: LossType;
  /** ISO-8601 date the loss occurred. */
  incidentDate: string;
  description: string;
  evidence: ClaimEvidence[];
  status: LossClaimStatus;
  payoutAmountUsd: number;
  submittedAt: string;
  updatedAt: string;
  paidAt?: string;
  reviewerNote?: string;
}

/** Transparent pool health figures shown on the portal. */
export interface InsurancePoolMetrics {
  totalCapitalUsd: number;
  reservedUsd: number;
  availableUsd: number;
  outstandingCoverageUsd: number;
  /** reserved / total capital, 0–1. */
  utilizationRatio: number;
  /** total capital / reserved guarantees; 1 means exactly fully backed. */
  reserveBackingRatio: number;
  /** reserveBackingRatio as a percentage, rounded to one decimal. */
  reserveBackingPercent: number;
  activePolicies: number;
  openClaims: number;
  paidClaims: number;
  healthy: boolean;
  updatedAt: string;
}

export interface BindPolicyInput {
  holder: string;
  plotId: string;
  coverageAmountUsd: number;
  now?: Date;
}

export interface SubmitClaimInput {
  policyId: string;
  holder: string;
  lossType: LossType;
  incidentDate: string;
  description: string;
  evidence: Array<{
    fileName: string;
    fileUrl: string;
    description?: string;
  }>;
  now?: Date;
}
