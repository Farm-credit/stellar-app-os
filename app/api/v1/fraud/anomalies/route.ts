/**
 * /api/v1/fraud/anomalies
 *
 * Fraud detection & anomaly monitoring (v1):
 * - POST: Run ML/statistical anomaly models on submitted telemetry events to
 *         detect double-selling, fake farmers, project inflation, and
 *         manipulated metrics, flagging anomalies for investigation.
 * - GET:  List flagged anomalies in the investigation queue (with optional
 *         pattern, severity, and status filters).
 * - PATCH: Update investigation status for a flagged anomaly.
 */

import { NextResponse } from 'next/server';
import { apiVersionHeaders } from '@/lib/api/versioning';
import {
  listInvestigationFlags,
  runFraudAnomalyMonitorV1,
  updateInvestigationStatus,
  type AnomalySeverity,
  type FraudPatternType,
  type FraudTelemetryEvent,
  type InvestigationStatus,
} from '@/lib/fraud/anomaly-model-v1';

export const runtime = 'nodejs';

const VALID_PATTERNS: Set<string> = new Set([
  'double_selling',
  'fake_farmer',
  'project_inflation',
  'manipulated_metrics',
]);

const VALID_SEVERITIES: Set<string> = new Set(['low', 'medium', 'high', 'critical']);

const VALID_STATUSES: Set<string> = new Set([
  'flagged_for_investigation',
  'under_investigation',
  'confirmed_fraud',
  'dismissed',
]);

function responseHeaders(): Record<string, string> {
  return {
    'Cache-Control': 'private, no-store',
    ...(apiVersionHeaders('v1') as Record<string, string>),
  };
}

export async function GET(request: Request): Promise<NextResponse> {
  const { searchParams } = new URL(request.url);
  const pattern = searchParams.get('pattern') ?? undefined;
  const severity = searchParams.get('severity') ?? undefined;
  const status = searchParams.get('status') ?? undefined;

  if (pattern && !VALID_PATTERNS.has(pattern)) {
    return NextResponse.json(
      { error: `Invalid pattern filter: ${pattern}` },
      { status: 400, headers: responseHeaders() }
    );
  }
  if (severity && !VALID_SEVERITIES.has(severity)) {
    return NextResponse.json(
      { error: `Invalid severity filter: ${severity}` },
      { status: 400, headers: responseHeaders() }
    );
  }
  if (status && !VALID_STATUSES.has(status)) {
    return NextResponse.json(
      { error: `Invalid status filter: ${status}` },
      { status: 400, headers: responseHeaders() }
    );
  }

  const flags = listInvestigationFlags({
    pattern: pattern as FraudPatternType | undefined,
    severity: severity as AnomalySeverity | undefined,
    status: status as InvestigationStatus | undefined,
  });

  return NextResponse.json(
    { total: flags.length, flags },
    { status: 200, headers: responseHeaders() }
  );
}

export async function POST(request: Request): Promise<NextResponse> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: 'Invalid JSON body' },
      { status: 400, headers: responseHeaders() }
    );
  }

  if (!body || typeof body !== 'object') {
    return NextResponse.json(
      { error: 'Expected JSON object with { events: FraudTelemetryEvent[] }' },
      { status: 400, headers: responseHeaders() }
    );
  }

  const payload = body as {
    events?: unknown;
    minScore?: unknown;
    autoFlag?: unknown;
  };

  if (!Array.isArray(payload.events)) {
    return NextResponse.json(
      { error: 'Expected { events: FraudTelemetryEvent[] }' },
      { status: 400, headers: responseHeaders() }
    );
  }

  const events = payload.events.filter(
    (item): item is FraudTelemetryEvent => Boolean(item) && typeof item === 'object'
  );

  const minScore =
    typeof payload.minScore === 'number' && Number.isFinite(payload.minScore)
      ? payload.minScore
      : undefined;
  const autoFlag = typeof payload.autoFlag === 'boolean' ? payload.autoFlag : undefined;

  const result = runFraudAnomalyMonitorV1(events, { minScore, autoFlag });
  return NextResponse.json(result, { status: 200, headers: responseHeaders() });
}

export async function PATCH(request: Request): Promise<NextResponse> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: 'Invalid JSON body' },
      { status: 400, headers: responseHeaders() }
    );
  }

  if (!body || typeof body !== 'object') {
    return NextResponse.json(
      { error: 'Expected { flagId: string, status: InvestigationStatus }' },
      { status: 400, headers: responseHeaders() }
    );
  }

  const { flagId, status } = body as { flagId?: unknown; status?: unknown };

  if (typeof flagId !== 'string' || !flagId.trim()) {
    return NextResponse.json(
      { error: 'Missing or invalid flagId' },
      { status: 400, headers: responseHeaders() }
    );
  }

  if (typeof status !== 'string' || !VALID_STATUSES.has(status)) {
    return NextResponse.json(
      { error: 'Invalid investigation status' },
      { status: 400, headers: responseHeaders() }
    );
  }

  const updated = updateInvestigationStatus(flagId, status as InvestigationStatus);
  if (!updated) {
    return NextResponse.json(
      { error: `Flag not found: ${flagId}` },
      { status: 404, headers: responseHeaders() }
    );
  }

  return NextResponse.json({ flag: updated }, { status: 200, headers: responseHeaders() });
}
