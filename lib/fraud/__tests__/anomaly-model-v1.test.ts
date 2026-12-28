import { beforeEach, describe, expect, it } from 'vitest';
import {
  clearInvestigationStore,
  computeZScore,
  FRAUD_MODEL_V1_VERSION,
  listInvestigationFlags,
  runFraudAnomalyMonitorV1,
  updateInvestigationStatus,
} from '../anomaly-model-v1';

describe('fraud anomaly monitor v1', () => {
  beforeEach(() => {
    clearInvestigationStore();
  });

  it('detects double-selling via priorSales and intra-batch duplicate credits', () => {
    const result = runFraudAnomalyMonitorV1([
      { id: 'e-1', creditId: 'CRD-100', priorSales: 2, distinctBuyerCount: 3 },
      { id: 'e-2', creditId: 'CRD-200', priorSales: 0 },
      { id: 'e-3', creditId: 'CRD-200', priorSales: 0 },
    ]);

    expect(result.modelVersion).toBe(FRAUD_MODEL_V1_VERSION);
    expect(result.summary.byPattern.double_selling).toBe(3);
    expect(result.flags.every((f) => f.status === 'flagged_for_investigation')).toBe(true);
  });

  it('detects fake farmers from KYC, account age, plot count, and shared identity clusters', () => {
    const result = runFraudAnomalyMonitorV1([
      {
        id: 'farmer-evt-1',
        farmerId: 'frm-99',
        kycVerified: false,
        accountAgeDays: 2,
        plotCount: 0,
        sharedIdentityCount: 4,
      },
    ]);

    expect(result.summary.byPattern.fake_farmer).toBe(1);
    const [flag] = result.flags;
    expect(flag.severity).toBe('critical');
    expect(flag.anomalyScore).toBeGreaterThanOrEqual(85);
    expect(flag.confidence).toBeGreaterThan(0.9);
  });

  it('detects project inflation when claimed units exceed verified units by >25%', () => {
    const result = runFraudAnomalyMonitorV1([
      {
        id: 'proj-evt-1',
        projectId: 'proj-42',
        claimedQuantity: 1500,
        verifiedQuantity: 500,
      },
    ]);

    expect(result.summary.byPattern.project_inflation).toBe(1);
    expect(result.flags[0].entityRef.projectId).toBe('proj-42');
    expect(result.flags[0].anomalyScore).toBeGreaterThanOrEqual(70);
  });

  it('detects manipulated metrics via z-score and unverified delta, ignoring audited changes', () => {
    expect(computeZScore(250, [100, 102, 98, 101, 99])).toBeGreaterThan(10);

    const result = runFraudAnomalyMonitorV1([
      {
        id: 'metric-unverified',
        projectId: 'proj-7',
        metricDeltaPct: 65,
        metricHistory: [100, 102, 98, 101, 99],
        currentMetricValue: 180,
        hasVerificationAudit: false,
      },
      {
        id: 'metric-audited',
        projectId: 'proj-8',
        metricDeltaPct: 65,
        metricHistory: [100, 102, 98, 101, 99],
        currentMetricValue: 180,
        hasVerificationAudit: true,
      },
    ]);

    expect(result.summary.byPattern.manipulated_metrics).toBe(1);
    expect(result.flags[0].eventId).toBe('metric-unverified');
  });

  it('does not flag clean events and supports investigation status transitions', () => {
    const clean = runFraudAnomalyMonitorV1([
      {
        id: 'clean-1',
        farmerId: 'frm-1',
        projectId: 'proj-1',
        creditId: 'CRD-1',
        priorSales: 0,
        kycVerified: true,
        accountAgeDays: 400,
        plotCount: 3,
        claimedQuantity: 100,
        verifiedQuantity: 95,
        metricDeltaPct: 5,
      },
    ]);

    expect(clean.summary.totalFlags).toBe(0);
    expect(listInvestigationFlags()).toHaveLength(0);

    const flagged = runFraudAnomalyMonitorV1([
      { id: 'bad-1', creditId: 'CRD-X', priorSales: 2 },
    ]);
    const flagId = flagged.flags[0].flagId;
    const updated = updateInvestigationStatus(flagId, 'under_investigation');
    expect(updated?.status).toBe('under_investigation');
    expect(listInvestigationFlags({ status: 'under_investigation' })).toHaveLength(1);
  });
});
