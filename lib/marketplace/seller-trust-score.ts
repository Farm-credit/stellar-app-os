import { z } from 'zod';
import type { Pool } from 'pg';

export const SellerTrustTierSchema = z.enum(['platinum', 'gold', 'silver', 'standard']);
export type SellerTrustTier = z.infer<typeof SellerTrustTierSchema>;

export const TrustCriterionSchema = z.object({
  key: z.enum(['survival_rate', 'audit_turnaround', 'dispute_history']),
  label: z.string(),
  score: z.number().min(0).max(100),
  valueLabel: z.string(),
  passed: z.boolean(),
});
export type TrustCriterion = z.infer<typeof TrustCriterionSchema>;

export const SellerTrustMetricsInputSchema = z.object({
  sellerId: z.string().min(1),
  kycVerified: z.boolean().default(false),
  totalTrees: z.number().int().min(0).default(0),
  survivingTrees: z.number().int().min(0).default(0),
  totalAudits: z.number().int().min(0).default(0),
  approvedAudits: z.number().int().min(0).default(0),
  overturnedAudits: z.number().int().min(0).default(0),
  averageAuditTurnaroundSeconds: z.number().min(0).nullable().default(null),
  totalDisputes: z.number().int().min(0).default(0),
  openDisputes: z.number().int().min(0).default(0),
  escalatedDisputes: z.number().int().min(0).default(0),
  resolvedDisputes: z.number().int().min(0).default(0),
});
export type SellerTrustMetricsInput = z.input<typeof SellerTrustMetricsInputSchema>;

export const SellerTrustScoreSchema = z.object({
  sellerId: z.string().min(1),
  isVerified: z.boolean(),
  trustScore: z.number().int().min(0).max(100),
  tier: SellerTrustTierSchema,
  survivalRatePercent: z.number().min(0).max(100).nullable(),
  averageAuditTurnaroundHours: z.number().min(0).nullable(),
  totalAudits: z.number().int().min(0),
  approvedAudits: z.number().int().min(0),
  totalDisputes: z.number().int().min(0),
  openDisputes: z.number().int().min(0),
  criteria: z.array(TrustCriterionSchema),
  updatedAt: z.string(),
});
export type SellerTrustScore = z.infer<typeof SellerTrustScoreSchema>;

export const SellerTrustQuerySchema = z.object({
  sellerIds: z
    .array(z.string().trim().min(1).max(128))
    .min(1, 'At least one sellerId is required')
    .max(50, 'At most 50 sellerIds may be queried at once'),
});

const WEIGHTS = {
  survivalRate: 0.45,
  auditTurnaround: 0.25,
  disputeHistory: 0.3,
} as const;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function roundToOneDecimal(value: number): number {
  return Math.round(value * 10) / 10;
}

function computeTurnaroundScore(averageTurnaroundHours: number | null): number {
  if (averageTurnaroundHours === null) {
    return 50;
  }
  if (averageTurnaroundHours <= 24) {
    return 100;
  }
  if (averageTurnaroundHours <= 72) {
    // 24h -> 100, 72h -> 70
    return clamp(100 - ((averageTurnaroundHours - 24) / 48) * 30, 70, 100);
  }
  if (averageTurnaroundHours <= 168) {
    // 72h -> 70, 168h -> 40
    return clamp(70 - ((averageTurnaroundHours - 72) / 96) * 30, 40, 70);
  }
  // > 7 days decays toward 10
  return clamp(40 - ((averageTurnaroundHours - 168) / 168) * 30, 10, 40);
}

function computeDisputeScore(
  totalDisputes: number,
  openDisputes: number,
  escalatedDisputes: number,
  overturnedAudits: number
): number {
  const penalty =
    totalDisputes * 8 + openDisputes * 12 + escalatedDisputes * 18 + overturnedAudits * 10;
  return clamp(100 - penalty, 0, 100);
}

function formatTurnaroundLabel(hours: number | null): string {
  if (hours === null) return 'No audits yet';
  if (hours < 1) return `${Math.max(1, Math.round(hours * 60))}m avg`;
  if (hours < 48) return `${roundToOneDecimal(hours)}h avg`;
  return `${roundToOneDecimal(hours / 24)}d avg`;
}

function resolveTier(score: number): SellerTrustTier {
  if (score >= 90) return 'platinum';
  if (score >= 75) return 'gold';
  if (score >= 60) return 'silver';
  return 'standard';
}

/**
 * Pure trust-score calculation derived from survival rate, audit turnaround, and dispute history.
 */
export function computeSellerTrustScore(
  rawInput: SellerTrustMetricsInput,
  now: Date = new Date()
): SellerTrustScore {
  const input = SellerTrustMetricsInputSchema.parse(rawInput);

  let survivalRatePercent: number | null = null;
  if (input.totalTrees > 0) {
    survivalRatePercent = roundToOneDecimal(
      clamp((input.survivingTrees / input.totalTrees) * 100, 0, 100)
    );
  } else if (input.totalAudits > 0) {
    survivalRatePercent = roundToOneDecimal(
      clamp((input.approvedAudits / input.totalAudits) * 100, 0, 100)
    );
  }

  const survivalScore = survivalRatePercent ?? 50;

  const averageAuditTurnaroundHours =
    input.averageAuditTurnaroundSeconds !== null
      ? roundToOneDecimal(input.averageAuditTurnaroundSeconds / 3600)
      : null;

  const turnaroundScore = Math.round(computeTurnaroundScore(averageAuditTurnaroundHours));

  const disputeScore = Math.round(
    computeDisputeScore(
      input.totalDisputes,
      input.openDisputes,
      input.escalatedDisputes,
      input.overturnedAudits
    )
  );

  const weightedScore =
    survivalScore * WEIGHTS.survivalRate +
    turnaroundScore * WEIGHTS.auditTurnaround +
    disputeScore * WEIGHTS.disputeHistory;

  const trustScore = Math.round(clamp(weightedScore, 0, 100));

  const hasSufficientAuditRecord = input.approvedAudits > 0 || input.kycVerified;
  const isVerified =
    hasSufficientAuditRecord && trustScore >= 60 && input.escalatedDisputes === 0;

  const criteria: TrustCriterion[] = [
    {
      key: 'survival_rate',
      label: 'Tree Survival Rate',
      score: Math.round(survivalScore),
      valueLabel: survivalRatePercent !== null ? `${survivalRatePercent}%` : 'No data',
      passed: survivalRatePercent !== null && survivalRatePercent >= 80,
    },
    {
      key: 'audit_turnaround',
      label: 'Audit Turnaround',
      score: turnaroundScore,
      valueLabel: formatTurnaroundLabel(averageAuditTurnaroundHours),
      passed: averageAuditTurnaroundHours !== null && averageAuditTurnaroundHours <= 72,
    },
    {
      key: 'dispute_history',
      label: 'Dispute History',
      score: disputeScore,
      valueLabel:
        input.totalDisputes === 0
          ? '0 disputes'
          : `${input.openDisputes} open / ${input.totalDisputes} total`,
      passed: input.openDisputes === 0 && input.escalatedDisputes === 0,
    },
  ];

  return {
    sellerId: input.sellerId,
    isVerified,
    trustScore,
    tier: resolveTier(trustScore),
    survivalRatePercent,
    averageAuditTurnaroundHours,
    totalAudits: input.totalAudits,
    approvedAudits: input.approvedAudits,
    totalDisputes: input.totalDisputes,
    openDisputes: input.openDisputes,
    criteria,
    updatedAt: now.toISOString(),
  };
}

interface SellerTrustDbRow {
  seller_key: string;
  kyc_status: string | null;
  total_trees: string | number;
  surviving_trees: string | number;
  total_audits: string | number;
  approved_audits: string | number;
  overturned_audits: string | number;
  average_turnaround_seconds: string | number | null;
  total_disputes: string | number;
  open_disputes: string | number;
  escalated_disputes: string | number;
  resolved_disputes: string | number;
}

function asInt(value: string | number | null | undefined): number {
  if (value === null || value === undefined) return 0;
  const parsed = typeof value === 'string' ? Number(value) : value;
  return Number.isFinite(parsed) ? Math.max(0, Math.trunc(parsed)) : 0;
}

function asNullableNumber(value: string | number | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  const parsed = typeof value === 'string' ? Number(value) : value;
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

/**
 * Fetches live seller trust metrics from Postgres (`planters`, `trees`, `verifier_audits`, `disputes`)
 * and computes verified status and trust scores for each requested sellerId.
 */
export async function getSellerTrustScores(
  pool: Pool,
  sellerIds: string[],
  now: Date = new Date()
): Promise<Record<string, SellerTrustScore>> {
  const { sellerIds: validatedIds } = SellerTrustQuerySchema.parse({ sellerIds });
  const uniqueIds = Array.from(new Set(validatedIds));

  const result = await pool.query<SellerTrustDbRow>(
    `WITH requested AS (
       SELECT unnest($1::text[]) AS seller_key
     ),
     matched_planters AS (
       SELECT r.seller_key,
              p.id AS planter_id,
              p.stellar_address,
              p.kyc_status
         FROM requested r
         LEFT JOIN planters p
           ON (p.stellar_address = r.seller_key OR p.id::text = r.seller_key)
          AND p.deleted_at IS NULL
     ),
     tree_stats AS (
       SELECT mp.seller_key,
              COUNT(t.id)::bigint AS total_trees,
              COUNT(t.id) FILTER (
                WHERE t.status IN ('planted', 'verified', 'completed')
              )::bigint AS surviving_trees
         FROM matched_planters mp
         LEFT JOIN trees t
           ON t.planter_id = mp.planter_id
          AND t.deleted_at IS NULL
        GROUP BY mp.seller_key
     ),
     audit_stats AS (
       SELECT mp.seller_key,
              COUNT(va.id)::bigint AS total_audits,
              COUNT(va.id) FILTER (WHERE va.decision = 'approved')::bigint AS approved_audits,
              COUNT(va.id) FILTER (WHERE va.dispute_outcome = 'overturned')::bigint AS overturned_audits,
              AVG(EXTRACT(EPOCH FROM (va.completed_at - va.assigned_at))) AS average_turnaround_seconds
         FROM matched_planters mp
         LEFT JOIN trees t
           ON t.planter_id = mp.planter_id
          AND t.deleted_at IS NULL
         LEFT JOIN verifier_audits va
           ON va.tree_id = t.id::text
           OR va.tree_id = t.tree_ref
           OR va.verifier_address = mp.seller_key
        GROUP BY mp.seller_key
     ),
     dispute_stats AS (
       SELECT mp.seller_key,
              COUNT(d.id)::bigint AS total_disputes,
              COUNT(d.id) FILTER (WHERE d.status IN ('open', 'under_review'))::bigint AS open_disputes,
              COUNT(d.id) FILTER (WHERE d.status = 'escalated')::bigint AS escalated_disputes,
              COUNT(d.id) FILTER (WHERE d.status IN ('resolved', 'closed'))::bigint AS resolved_disputes
         FROM matched_planters mp
         LEFT JOIN trees t
           ON t.planter_id = mp.planter_id
          AND t.deleted_at IS NULL
         LEFT JOIN disputes d
           ON d.tree_id = t.id
        GROUP BY mp.seller_key
     )
     SELECT mp.seller_key,
            mp.kyc_status,
            COALESCE(ts.total_trees, 0) AS total_trees,
            COALESCE(ts.surviving_trees, 0) AS surviving_trees,
            COALESCE(aus.total_audits, 0) AS total_audits,
            COALESCE(aus.approved_audits, 0) AS approved_audits,
            COALESCE(aus.overturned_audits, 0) AS overturned_audits,
            aus.average_turnaround_seconds,
            COALESCE(ds.total_disputes, 0) AS total_disputes,
            COALESCE(ds.open_disputes, 0) AS open_disputes,
            COALESCE(ds.escalated_disputes, 0) AS escalated_disputes,
            COALESCE(ds.resolved_disputes, 0) AS resolved_disputes
       FROM matched_planters mp
       LEFT JOIN tree_stats ts ON ts.seller_key = mp.seller_key
       LEFT JOIN audit_stats aus ON aus.seller_key = mp.seller_key
       LEFT JOIN dispute_stats ds ON ds.seller_key = mp.seller_key`,
    [uniqueIds]
  );

  const scores: Record<string, SellerTrustScore> = {};

  for (const row of result.rows) {
    scores[row.seller_key] = computeSellerTrustScore(
      {
        sellerId: row.seller_key,
        kycVerified: row.kyc_status === 'verified',
        totalTrees: asInt(row.total_trees),
        survivingTrees: asInt(row.surviving_trees),
        totalAudits: asInt(row.total_audits),
        approvedAudits: asInt(row.approved_audits),
        overturnedAudits: asInt(row.overturned_audits),
        averageAuditTurnaroundSeconds: asNullableNumber(row.average_turnaround_seconds),
        totalDisputes: asInt(row.total_disputes),
        openDisputes: asInt(row.open_disputes),
        escalatedDisputes: asInt(row.escalated_disputes),
        resolvedDisputes: asInt(row.resolved_disputes),
      },
      now
    );
  }

  return scores;
}
