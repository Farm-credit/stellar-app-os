/**
 * Fraud Detection & Anomaly Monitoring Engine (v1)
 *
 * Statistical / ML-inspired anomaly detection models for flagging suspicious
 * patterns in carbon credit and agroforestry operations:
 *   1. Double-selling (duplicate credit/parcel sales across buyers or batches)
 *   2. Fake farmers (identity, KYC, account-age, plot, and cluster anomalies)
 *   3. Project inflation (claimed vs verified output & cohort z-score outliers)
 *   4. Manipulated metrics (unverified metric spikes & distribution drift)
 *
 * Detected anomalies are scored (0-100), assigned confidence & severity, and
 * flagged for investigation.
 */

export type FraudPatternType =
  | 'double_selling'
  | 'fake_farmer'
  | 'project_inflation'
  | 'manipulated_metrics';

export type AnomalySeverity = 'low' | 'medium' | 'high' | 'critical';

export type InvestigationStatus =
  | 'flagged_for_investigation'
  | 'under_investigation'
  | 'confirmed_fraud'
  | 'dismissed';

export interface FraudTelemetryEvent {
  id?: string;
  farmerId?: string;
  projectId?: string;
  creditId?: string;
  parcelId?: string;
  buyerId?: string;
  timestamp?: string;
  /** Number of prior sales recorded for this credit/parcel */
  priorSales?: number;
  /** Distinct buyer IDs associated with this credit/parcel */
  distinctBuyerCount?: number;
  /** Whether farmer KYC is verified */
  kycVerified?: boolean;
  /** Account age in days */
  accountAgeDays?: number;
  /** Registered farm/plot count */
  plotCount?: number;
  /** Number of accounts sharing the same device/IP/payout wallet */
  sharedIdentityCount?: number;
  /** Claimed carbon/tree units */
  claimedQuantity?: number;
  /** Independently verified carbon/tree units */
  verifiedQuantity?: number;
  /** Percentage change in reported impact metric */
  metricDeltaPct?: number;
  /** Whether a verification audit accompanied the metric change */
  hasVerificationAudit?: boolean;
  /** Optional historical metric series for z-score anomaly detection */
  metricHistory?: number[];
  /** Current reported metric value (paired with metricHistory) */
  currentMetricValue?: number;
}

export interface AnomalyFeatureContribution {
  feature: string;
  value: number;
  weight: number;
  contribution: number;
}

export interface FraudAnomalyFlag {
  flagId: string;
  eventId: string;
  pattern: FraudPatternType;
  severity: AnomalySeverity;
  /** Normalized anomaly score in [0, 100] */
  anomalyScore: number;
  /** Model confidence in [0, 1] */
  confidence: number;
  modelVersion: string;
  reason: string;
  features: AnomalyFeatureContribution[];
  recommendedAction: string;
  status: InvestigationStatus;
  flaggedAt: string;
  entityRef: {
    farmerId?: string;
    projectId?: string;
    creditId?: string;
    parcelId?: string;
  };
}

export interface FraudScanV1Options {
  /** Minimum anomaly score (0-100) required to emit a flag. Default: 40 */
  minScore?: number;
  /** Whether to persist emitted flags into the investigation queue. Default: true */
  autoFlag?: boolean;
}

export interface FraudScanV1Summary {
  totalEvents: number;
  flaggedEvents: number;
  totalFlags: number;
  byPattern: Record<FraudPatternType, number>;
  bySeverity: Record<AnomalySeverity, number>;
}

export interface FraudScanV1Result {
  modelVersion: string;
  scannedAt: string;
  summary: FraudScanV1Summary;
  flags: FraudAnomalyFlag[];
}

export const FRAUD_MODEL_V1_VERSION = 'fraud-anomaly-v1.0.0';

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Logistic sigmoid squashing function used to map weighted feature scores
 * into a smooth [0, 1] confidence probability.
 */
function sigmoid(x: number): number {
  return 1 / (1 + Math.exp(-x));
}

/**
 * Computes population mean and standard deviation for a numeric series.
 */
export function computeStats(values: number[]): { mean: number; stdDev: number } {
  if (values.length === 0) return { mean: 0, stdDev: 0 };
  const mean = values.reduce((acc, v) => acc + v, 0) / values.length;
  const variance =
    values.reduce((acc, v) => acc + (v - mean) * (v - mean), 0) / values.length;
  return { mean, stdDev: Math.sqrt(variance) };
}

/**
 * Computes absolute z-score of a value against a historical series.
 */
export function computeZScore(value: number, history: number[]): number {
  if (history.length < 2) return 0;
  const { mean, stdDev } = computeStats(history);
  if (stdDev === 0) {
    return value === mean ? 0 : 10;
  }
  return Math.abs(value - mean) / stdDev;
}

export function severityFromScore(score: number): AnomalySeverity {
  if (score >= 85) return 'critical';
  if (score >= 70) return 'high';
  if (score >= 50) return 'medium';
  return 'low';
}

function recommendedActionFor(
  pattern: FraudPatternType,
  severity: AnomalySeverity
): string {
  const prefix =
    severity === 'critical' || severity === 'high'
      ? 'Freeze affected credits/payouts and escalate to compliance team:'
      : 'Queue for analyst review:';

  switch (pattern) {
    case 'double_selling':
      return `${prefix} cross-check credit registry serials and settlement ledger for duplicate transfers.`;
    case 'fake_farmer':
      return `${prefix} verify farmer KYC documents, land title/plot coordinates, and payout wallet ownership.`;
    case 'project_inflation':
      return `${prefix} reconcile claimed units against satellite/field verification audit reports.`;
    case 'manipulated_metrics':
      return `${prefix} inspect raw telemetry logs and require signed third-party verification before publishing.`;
  }
}

function buildFlag(params: {
  event: FraudTelemetryEvent;
  eventId: string;
  pattern: FraudPatternType;
  rawScore: number;
  features: AnomalyFeatureContribution[];
  reason: string;
  nowIso: string;
}): FraudAnomalyFlag {
  const anomalyScore = Math.round(clamp(params.rawScore, 0, 100));
  const severity = severityFromScore(anomalyScore);
  const confidence = round2(sigmoid((anomalyScore - 45) / 14));
  const flagId = `flg_${params.pattern}_${params.eventId}_${Date.now().toString(36)}`;

  return {
    flagId,
    eventId: params.eventId,
    pattern: params.pattern,
    severity,
    anomalyScore,
    confidence,
    modelVersion: FRAUD_MODEL_V1_VERSION,
    reason: params.reason,
    features: params.features,
    recommendedAction: recommendedActionFor(params.pattern, severity),
    status: 'flagged_for_investigation',
    flaggedAt: params.nowIso,
    entityRef: {
      ...(params.event.farmerId ? { farmerId: params.event.farmerId } : {}),
      ...(params.event.projectId ? { projectId: params.event.projectId } : {}),
      ...(params.event.creditId ? { creditId: params.event.creditId } : {}),
      ...(params.event.parcelId ? { parcelId: params.event.parcelId } : {}),
    },
  };
}

/**
 * Model 1: Double-selling detector.
 * Detects credits/parcels sold multiple times or appearing multiple times in the same batch.
 */
function detectDoubleSelling(
  event: FraudTelemetryEvent,
  eventId: string,
  batchCreditCounts: Map<string, number>,
  nowIso: string
): FraudAnomalyFlag | null {
  const priorSales = Math.max(0, event.priorSales ?? 0);
  const distinctBuyers = Math.max(0, event.distinctBuyerCount ?? 0);
  const batchDuplicates =
    event.creditId ? Math.max(0, (batchCreditCounts.get(event.creditId) ?? 1) - 1) : 0;

  if (priorSales === 0 && distinctBuyers <= 1 && batchDuplicates === 0) {
    return null;
  }

  const features: AnomalyFeatureContribution[] = [
    {
      feature: 'prior_sales_count',
      value: priorSales,
      weight: 25,
      contribution: Math.min(60, priorSales * 25),
    },
    {
      feature: 'distinct_buyer_overlap',
      value: Math.max(0, distinctBuyers - 1),
      weight: 20,
      contribution: Math.min(40, Math.max(0, distinctBuyers - 1) * 20),
    },
    {
      feature: 'batch_duplicate_credit',
      value: batchDuplicates,
      weight: 35,
      contribution: Math.min(50, batchDuplicates * 35),
    },
  ].filter((f) => f.contribution > 0);

  const rawScore = 35 + features.reduce((sum, f) => sum + f.contribution, 0);
  const ref = event.creditId ?? event.parcelId ?? eventId;
  const reason = `Potential double-selling on ${ref}: priorSales=${priorSales}, distinctBuyers=${distinctBuyers}, batchDuplicates=${batchDuplicates}.`;

  return buildFlag({
    event,
    eventId,
    pattern: 'double_selling',
    rawScore,
    features,
    reason,
    nowIso,
  });
}

/**
 * Model 2: Fake farmer detector.
 * Evaluates KYC status, account age, plot registration, and shared identity clusters.
 */
function detectFakeFarmer(
  event: FraudTelemetryEvent,
  eventId: string,
  nowIso: string
): FraudAnomalyFlag | null {
  const noKyc = event.kycVerified === false;
  const accountAgeDays = event.accountAgeDays ?? 365;
  const youngAccount = accountAgeDays < 14;
  const noPlots = event.plotCount !== undefined && event.plotCount <= 0;
  const sharedIdentity = Math.max(0, (event.sharedIdentityCount ?? 1) - 1);

  if (!noKyc && !youngAccount && !noPlots && sharedIdentity === 0) {
    return null;
  }

  const features: AnomalyFeatureContribution[] = [];
  if (noKyc) {
    features.push({
      feature: 'kyc_unverified',
      value: 1,
      weight: 35,
      contribution: 35,
    });
  }
  if (youngAccount) {
    const ageRisk = Math.round(((14 - Math.max(0, accountAgeDays)) / 14) * 25);
    features.push({
      feature: 'account_age_days',
      value: accountAgeDays,
      weight: 25,
      contribution: Math.max(10, ageRisk),
    });
  }
  if (noPlots) {
    features.push({
      feature: 'zero_registered_plots',
      value: 0,
      weight: 25,
      contribution: 25,
    });
  }
  if (sharedIdentity > 0) {
    features.push({
      feature: 'shared_identity_cluster',
      value: sharedIdentity + 1,
      weight: 15,
      contribution: Math.min(35, sharedIdentity * 15),
    });
  }

  const rawScore = 15 + features.reduce((sum, f) => sum + f.contribution, 0);
  const reason = `Suspicious farmer profile (${event.farmerId ?? 'unknown'}): failed identity/cluster anomaly checks.`;

  return buildFlag({
    event,
    eventId,
    pattern: 'fake_farmer',
    rawScore,
    features,
    reason,
    nowIso,
  });
}

/**
 * Model 3: Project inflation detector.
 * Compares claimed vs verified quantities and flags excessive inflation ratios.
 */
function detectProjectInflation(
  event: FraudTelemetryEvent,
  eventId: string,
  nowIso: string
): FraudAnomalyFlag | null {
  const claimed = event.claimedQuantity ?? 0;
  const verified = event.verifiedQuantity;

  if (claimed <= 0 || verified === undefined || verified < 0) {
    return null;
  }

  const baseline = Math.max(verified, 1);
  const ratio = claimed / baseline;
  if (ratio <= 1.25) {
    return null;
  }

  const inflationPct = Math.round(((claimed - verified) / baseline) * 100);
  const ratioContribution = Math.min(60, Math.round((ratio - 1) * 35));
  const volumeContribution = claimed >= 1000 ? 15 : claimed >= 250 ? 8 : 0;

  const features: AnomalyFeatureContribution[] = [
    {
      feature: 'claimed_to_verified_ratio',
      value: round2(ratio),
      weight: 35,
      contribution: ratioContribution,
    },
  ];
  if (volumeContribution > 0) {
    features.push({
      feature: 'high_claimed_volume',
      value: claimed,
      weight: 15,
      contribution: volumeContribution,
    });
  }

  const rawScore = 35 + ratioContribution + volumeContribution;
  const reason = `Project ${event.projectId ?? 'unknown'} claimed ${claimed} units vs ${verified} verified (${inflationPct}% inflation).`;

  return buildFlag({
    event,
    eventId,
    pattern: 'project_inflation',
    rawScore,
    features,
    reason,
    nowIso,
  });
}

/**
 * Model 4: Manipulated metrics detector.
 * Uses z-score anomaly detection over historical series and/or unverified delta spikes.
 */
function detectManipulatedMetrics(
  event: FraudTelemetryEvent,
  eventId: string,
  nowIso: string
): FraudAnomalyFlag | null {
  const absDelta = Math.abs(event.metricDeltaPct ?? 0);
  const hasAudit = event.hasVerificationAudit === true;
  const zScore =
    event.metricHistory &&
    event.metricHistory.length >= 2 &&
    event.currentMetricValue !== undefined
      ? computeZScore(event.currentMetricValue, event.metricHistory)
      : 0;

  const deltaAnomaly = absDelta >= 35 && !hasAudit;
  const zScoreAnomaly = zScore >= 2.5 && !hasAudit;

  if (!deltaAnomaly && !zScoreAnomaly) {
    return null;
  }

  const features: AnomalyFeatureContribution[] = [];
  if (deltaAnomaly) {
    features.push({
      feature: 'unverified_metric_delta_pct',
      value: event.metricDeltaPct ?? 0,
      weight: 1,
      contribution: Math.min(50, Math.round(absDelta * 0.8)),
    });
  }
  if (zScoreAnomaly) {
    features.push({
      feature: 'metric_z_score',
      value: round2(zScore),
      weight: 12,
      contribution: Math.min(50, Math.round(zScore * 12)),
    });
  }

  const rawScore = 25 + features.reduce((sum, f) => sum + f.contribution, 0);
  const reason = `Unverified metric anomaly on ${event.projectId ?? eventId}: delta=${event.metricDeltaPct ?? 0}%, zScore=${round2(zScore)}.`;

  return buildFlag({
    event,
    eventId,
    pattern: 'manipulated_metrics',
    rawScore,
    features,
    reason,
    nowIso,
  });
}

// ---------------------------------------------------------------------------
// In-memory investigation queue (v1)
// ---------------------------------------------------------------------------

const investigationStore = new Map<string, FraudAnomalyFlag>();

export function clearInvestigationStore(): void {
  investigationStore.clear();
}

export function listInvestigationFlags(filters?: {
  pattern?: FraudPatternType;
  severity?: AnomalySeverity;
  status?: InvestigationStatus;
}): FraudAnomalyFlag[] {
  let items = Array.from(investigationStore.values());
  if (filters?.pattern) {
    items = items.filter((f) => f.pattern === filters.pattern);
  }
  if (filters?.severity) {
    items = items.filter((f) => f.severity === filters.severity);
  }
  if (filters?.status) {
    items = items.filter((f) => f.status === filters.status);
  }
  return items.sort((a, b) => b.anomalyScore - a.anomalyScore);
}

export function updateInvestigationStatus(
  flagId: string,
  status: InvestigationStatus
): FraudAnomalyFlag | null {
  const existing = investigationStore.get(flagId);
  if (!existing) return null;
  const updated: FraudAnomalyFlag = { ...existing, status };
  investigationStore.set(flagId, updated);
  return updated;
}

/**
 * Runs all v1 anomaly detection models over a batch of telemetry events.
 */
export function runFraudAnomalyMonitorV1(
  events: FraudTelemetryEvent[],
  options: FraudScanV1Options = {}
): FraudScanV1Result {
  const minScore = options.minScore ?? 40;
  const autoFlag = options.autoFlag ?? true;
  const nowIso = new Date().toISOString();

  // Pre-compute batch credit frequencies for intra-batch double-selling detection
  const batchCreditCounts = new Map<string, number>();
  for (const evt of events) {
    if (evt.creditId) {
      batchCreditCounts.set(evt.creditId, (batchCreditCounts.get(evt.creditId) ?? 0) + 1);
    }
  }

  const allFlags: FraudAnomalyFlag[] = [];

  events.forEach((event, index) => {
    const eventId = event.id || `evt-${index + 1}`;
    const candidates = [
      detectDoubleSelling(event, eventId, batchCreditCounts, nowIso),
      detectFakeFarmer(event, eventId, nowIso),
      detectProjectInflation(event, eventId, nowIso),
      detectManipulatedMetrics(event, eventId, nowIso),
    ];

    for (const candidate of candidates) {
      if (candidate && candidate.anomalyScore >= minScore) {
        allFlags.push(candidate);
        if (autoFlag) {
          investigationStore.set(candidate.flagId, candidate);
        }
      }
    }
  });

  const byPattern: Record<FraudPatternType, number> = {
    double_selling: 0,
    fake_farmer: 0,
    project_inflation: 0,
    manipulated_metrics: 0,
  };
  const bySeverity: Record<AnomalySeverity, number> = {
    low: 0,
    medium: 0,
    high: 0,
    critical: 0,
  };

  for (const f of allFlags) {
    byPattern[f.pattern] += 1;
    bySeverity[f.severity] += 1;
  }

  return {
    modelVersion: FRAUD_MODEL_V1_VERSION,
    scannedAt: nowIso,
    summary: {
      totalEvents: events.length,
      flaggedEvents: new Set(allFlags.map((f) => f.eventId)).size,
      totalFlags: allFlags.length,
      byPattern,
      bySeverity,
    },
    flags: allFlags,
  };
}
