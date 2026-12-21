'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  FileCheck2,
  Loader2,
  ShieldCheck,
  Umbrella,
  Wallet,
} from 'lucide-react';
import { Badge } from '@/components/atoms/Badge';
import { Button } from '@/components/atoms/Button';
import { Input } from '@/components/atoms/Input';
import { Select } from '@/components/atoms/Select';
import { Textarea } from '@/components/atoms/Textarea';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/molecules/Card';
import type {
  InsurancePlot,
  InsurancePolicy,
  InsurancePoolMetrics,
  LossClaim,
  LossClaimStatus,
  LossType,
  PremiumQuote,
} from '@/lib/insurance/types';

const LOSS_TYPE_OPTIONS: Array<{ value: LossType; label: string }> = [
  { value: 'drought', label: 'Drought / water stress' },
  { value: 'fire', label: 'Fire damage' },
  { value: 'flood', label: 'Flooding' },
  { value: 'pest', label: 'Pest or disease outbreak' },
  { value: 'verification_failure', label: 'Carbon verification failure' },
  { value: 'other', label: 'Other documented loss' },
];

const CLAIM_STATUS_LABELS: Record<LossClaimStatus, string> = {
  submitted: 'Submitted',
  under_review: 'Under review',
  approved: 'Approved — payout queued',
  paid: 'Paid',
  rejected: 'Rejected',
};

const CLAIM_STATUS_VARIANTS: Record<
  LossClaimStatus,
  'default' | 'secondary' | 'accent' | 'destructive' | 'outline' | 'success'
> = {
  submitted: 'secondary',
  under_review: 'accent',
  approved: 'default',
  paid: 'success',
  rejected: 'destructive',
};

const usd = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  maximumFractionDigits: 0,
});

const usdPrecise = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  const data = (await response.json().catch(() => ({}))) as T & { error?: string };
  if (!response.ok) throw new Error(data.error ?? 'The request could not be completed.');
  return data;
}

export function CarbonInsurancePortal() {
  const [plots, setPlots] = useState<InsurancePlot[]>([]);
  const [pool, setPool] = useState<InsurancePoolMetrics | null>(null);
  const [holder, setHolder] = useState('');
  const [plotId, setPlotId] = useState('');
  const [coverage, setCoverage] = useState('100000');
  const [quote, setQuote] = useState<PremiumQuote | null>(null);
  const [policies, setPolicies] = useState<InsurancePolicy[]>([]);
  const [claims, setClaims] = useState<LossClaim[]>([]);
  const [claimPolicyId, setClaimPolicyId] = useState('');
  const [lossType, setLossType] = useState<LossType>('drought');
  const [incidentDate, setIncidentDate] = useState(todayIso());
  const [description, setDescription] = useState('');
  const [evidenceName, setEvidenceName] = useState('');
  const [evidenceUrl, setEvidenceUrl] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);

  const loadBook = useCallback(async (policyholder: string) => {
    if (!policyholder.trim()) {
      setPolicies([]);
      setClaims([]);
      return;
    }
    const query = encodeURIComponent(policyholder.trim());
    const [policyData, claimData] = await Promise.all([
      requestJson<{ policies: InsurancePolicy[] }>(`/api/insurance/policies?holder=${query}`),
      requestJson<{ claims: LossClaim[] }>(`/api/insurance/claims?holder=${query}`),
    ]);
    setPolicies(policyData.policies);
    setClaims(claimData.claims);
    const active = policyData.policies.find((policy) => policy.status === 'active');
    setClaimPolicyId((current) => {
      if (current && policyData.policies.some((policy) => policy.id === current)) return current;
      return active?.id ?? '';
    });
  }, []);

  const loadPool = useCallback(async () => {
    const data = await requestJson<{ pool: InsurancePoolMetrics }>('/api/insurance/pool');
    setPool(data.pool);
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [plotData, poolData] = await Promise.all([
          requestJson<{ plots: InsurancePlot[] }>('/api/insurance/plots'),
          requestJson<{ pool: InsurancePoolMetrics }>('/api/insurance/pool'),
        ]);
        if (cancelled) return;
        setPlots(plotData.plots);
        setPlotId(plotData.plots[0]?.id ?? '');
        setPool(poolData.pool);
      } catch (error) {
        if (!cancelled) {
          setMessage({
            tone: 'error',
            text: error instanceof Error ? error.message : 'Unable to load the insurance book.',
          });
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const selectedPlot = plots.find((plot) => plot.id === plotId);

  async function requestQuote() {
    setBusy('quote');
    setMessage(null);
    setQuote(null);
    try {
      const data = await requestJson<{ quote: PremiumQuote }>('/api/insurance/quotes', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ plotId, coverageAmountUsd: Number(coverage) }),
      });
      setQuote(data.quote);
    } catch (error) {
      setMessage({
        tone: 'error',
        text: error instanceof Error ? error.message : 'Unable to quote this coverage.',
      });
    } finally {
      setBusy(null);
    }
  }

  async function bindCoverage() {
    if (!quote) return;
    setBusy('bind');
    setMessage(null);
    try {
      const data = await requestJson<{ policy: InsurancePolicy }>('/api/insurance/policies', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          holder,
          plotId: quote.plotId,
          coverageAmountUsd: quote.coverageAmountUsd,
        }),
      });
      setMessage({
        tone: 'success',
        text: `Coverage bound. Policy ${data.policy.id} reserves ${usd.format(
          data.policy.reservedAmountUsd
        )} for a guaranteed ${usd.format(data.policy.guaranteedPayoutUsd)} payout.`,
      });
      setQuote(null);
      await Promise.all([loadPool(), loadBook(holder)]);
    } catch (error) {
      setMessage({
        tone: 'error',
        text: error instanceof Error ? error.message : 'Unable to bind coverage.',
      });
    } finally {
      setBusy(null);
    }
  }

  async function fileClaim() {
    if (!claimPolicyId) {
      setMessage({ tone: 'error', text: 'Select a policy before filing a claim.' });
      return;
    }
    setBusy('claim');
    setMessage(null);
    try {
      const data = await requestJson<{ claim: LossClaim }>('/api/insurance/claims', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          policyId: claimPolicyId,
          holder,
          lossType,
          incidentDate,
          description,
          evidence: [{ fileName: evidenceName, fileUrl: evidenceUrl }],
        }),
      });
      setMessage({
        tone: 'success',
        text: `Claim ${data.claim.id} submitted. Track its payout status below.`,
      });
      setDescription('');
      setEvidenceName('');
      setEvidenceUrl('');
      await Promise.all([loadPool(), loadBook(holder)]);
    } catch (error) {
      setMessage({
        tone: 'error',
        text: error instanceof Error ? error.message : 'Unable to submit the claim.',
      });
    } finally {
      setBusy(null);
    }
  }

  const activePolicies = policies.filter((policy) => policy.status === 'active');

  return (
    <div className="mx-auto max-w-6xl space-y-8">
      <header className="space-y-3">
        <p className="flex items-center gap-2 text-sm font-medium uppercase tracking-wide text-stellar-purple">
          <Umbrella className="h-4 w-4" /> Parametric carbon insurance
        </p>
        <h1 className="text-3xl font-bold text-foreground md:text-4xl">
          Protect reforestation plots from verification and climate losses
        </h1>
        <p className="max-w-3xl text-muted-foreground">
          Quote a premium, bind coverage against the shared reserve pool, and file documented loss
          claims. Every policy reserves its full guaranteed payout before it becomes active, and the
          pool&apos;s utilization is visible to everyone.
        </p>
      </header>

      {message && (
        <div
          data-testid="insurance-message"
          role={message.tone === 'error' ? 'alert' : 'status'}
          className={`flex items-start gap-2 rounded-xl border p-4 text-sm ${
            message.tone === 'error'
              ? 'border-destructive/40 bg-destructive/5 text-destructive'
              : 'border-emerald-200 bg-emerald-50 text-emerald-900'
          }`}
        >
          {message.tone === 'error' ? (
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          ) : (
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
          )}
          <span>{message.text}</span>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-[1.15fr_0.85fr]">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-xl">
              <ShieldCheck className="h-5 w-5 text-stellar-blue" /> Quote and bind coverage
            </CardTitle>
            <CardDescription>
              Premiums are 5% of coverage. The pool reserves 80% of coverage as the guaranteed
              payout, matching the carbon-insurance contract.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
            <div className="space-y-2">
              <label htmlFor="insurance-holder" className="text-sm font-medium">
                Sponsor email or Stellar address
              </label>
              <Input
                id="insurance-holder"
                value={holder}
                onChange={(event) => setHolder(event.target.value)}
                placeholder="sponsor@example.org or G…"
                autoComplete="email"
              />
            </div>

            <div className="space-y-2">
              <label htmlFor="insurance-plot" className="text-sm font-medium">
                Active reforestation plot
              </label>
              <Select
                id="insurance-plot"
                value={plotId}
                onChange={(event) => {
                  setPlotId(event.target.value);
                  setQuote(null);
                }}
              >
                {plots.map((plot) => (
                  <option key={plot.id} value={plot.id}>
                    {plot.name} — {plot.riskRating} risk
                  </option>
                ))}
              </Select>
              {selectedPlot && (
                <p className="text-xs text-muted-foreground">
                  {selectedPlot.areaHectares.toLocaleString()} ha ·{' '}
                  {selectedPlot.treeCount.toLocaleString()} trees · {selectedPlot.region},{' '}
                  {selectedPlot.country} · {selectedPlot.verificationStatus}
                </p>
              )}
            </div>

            <div className="space-y-2">
              <label htmlFor="insurance-coverage" className="text-sm font-medium">
                Coverage amount (USD)
              </label>
              <Input
                id="insurance-coverage"
                type="number"
                min={1_000}
                step={1_000}
                value={coverage}
                onChange={(event) => {
                  setCoverage(event.target.value);
                  setQuote(null);
                }}
              />
            </div>

            <div className="flex flex-wrap gap-3">
              <Button
                type="button"
                stellar="primary"
                onClick={requestQuote}
                disabled={busy === 'quote' || !plotId}
              >
                {busy === 'quote' ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
                Get premium quote
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => void loadBook(holder)}
                disabled={!holder.trim()}
              >
                Load my policies
              </Button>
            </div>

            {quote && (
              <div
                data-testid="insurance-quote"
                className="rounded-xl border border-stellar-blue/30 bg-stellar-blue/5 p-4"
              >
                <div className="grid gap-3 text-sm sm:grid-cols-2">
                  <div>
                    <p className="text-muted-foreground">Premium due</p>
                    <p data-testid="insurance-quote-premium" className="text-lg font-semibold">
                      {usdPrecise.format(quote.premiumAmountUsd)}
                    </p>
                  </div>
                  <div>
                    <p className="text-muted-foreground">Guaranteed payout</p>
                    <p className="text-lg font-semibold">
                      {usdPrecise.format(quote.guaranteedPayoutUsd)}
                    </p>
                  </div>
                  <div>
                    <p className="text-muted-foreground">Reserve required</p>
                    <p>{usdPrecise.format(quote.reserveRequiredUsd)}</p>
                  </div>
                  <div>
                    <p className="text-muted-foreground">Pool reserve available</p>
                    <p>{usdPrecise.format(quote.availableReserveUsd)}</p>
                  </div>
                </div>
                <p className="mt-3 text-xs text-muted-foreground">
                  Quote valid until {new Date(quote.expiresAt).toLocaleTimeString()} ·{' '}
                  {quote.termDays}-day policy term
                </p>
                {!quote.canBind && (
                  <p className="mt-2 text-sm text-destructive">
                    The pool cannot reserve this payout yet. Lower the coverage or wait for an
                    underwriter top-up.
                  </p>
                )}
                <Button
                  type="button"
                  stellar="success"
                  className="mt-4"
                  onClick={bindCoverage}
                  disabled={!quote.canBind || !holder.trim() || busy === 'bind'}
                >
                  {busy === 'bind' ? (
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  ) : (
                    <ShieldCheck className="mr-2 h-4 w-4" />
                  )}
                  Bind coverage
                </Button>
              </div>
            )}
          </CardContent>
        </Card>

        <Card data-testid="insurance-pool-card">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-xl">
              <Wallet className="h-5 w-5 text-stellar-green" /> Pool transparency
            </CardTitle>
            <CardDescription>
              Reserve backing and utilization update as policies are bound and claims are paid.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
            <div className="grid grid-cols-2 gap-4 text-sm">
              <div>
                <p className="text-muted-foreground">Total capital</p>
                <p className="text-xl font-semibold">
                  {pool ? usd.format(pool.totalCapitalUsd) : '—'}
                </p>
              </div>
              <div>
                <p className="text-muted-foreground">Available</p>
                <p className="text-xl font-semibold">
                  {pool ? usd.format(pool.availableUsd) : '—'}
                </p>
              </div>
              <div>
                <p className="text-muted-foreground">Reserved</p>
                <p>{pool ? usd.format(pool.reservedUsd) : '—'}</p>
              </div>
              <div>
                <p className="text-muted-foreground">Outstanding coverage</p>
                <p>{pool ? usd.format(pool.outstandingCoverageUsd) : '—'}</p>
              </div>
            </div>

            <div>
              <div className="mb-1 flex items-center justify-between text-sm">
                <span>Pool utilization</span>
                <span data-testid="insurance-pool-utilization">
                  {pool ? `${(pool.utilizationRatio * 100).toFixed(1)}%` : '—'}
                </span>
              </div>
              <div className="h-2 overflow-hidden rounded-full bg-muted">
                <div
                  className="h-full bg-stellar-blue"
                  style={{ width: `${Math.min(100, (pool?.utilizationRatio ?? 0) * 100)}%` }}
                />
              </div>
            </div>

            <div className="flex items-center justify-between rounded-lg border p-3 text-sm">
              <span>Reserve backing</span>
              <Badge
                data-testid="insurance-pool-backing"
                variant={pool?.healthy ? 'success' : 'destructive'}
              >
                {pool ? `${pool.reserveBackingPercent.toFixed(0)}% backed` : '—'}
              </Badge>
            </div>

            <dl className="grid grid-cols-3 gap-2 text-center text-sm">
              <div className="rounded-lg bg-muted/50 p-2">
                <dt className="text-xs text-muted-foreground">Active</dt>
                <dd className="font-semibold">{pool?.activePolicies ?? 0}</dd>
              </div>
              <div className="rounded-lg bg-muted/50 p-2">
                <dt className="text-xs text-muted-foreground">Open claims</dt>
                <dd className="font-semibold">{pool?.openClaims ?? 0}</dd>
              </div>
              <div className="rounded-lg bg-muted/50 p-2">
                <dt className="text-xs text-muted-foreground">Paid claims</dt>
                <dd className="font-semibold">{pool?.paidClaims ?? 0}</dd>
              </div>
            </dl>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-xl">
            <FileCheck2 className="h-5 w-5 text-stellar-purple" /> Policies and loss claims
          </CardTitle>
          <CardDescription>
            Submit a documented claim against an active policy, then follow its payout status.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-8">
          <section className="space-y-3" aria-labelledby="insurance-policies-heading">
            <h2 id="insurance-policies-heading" className="text-lg font-semibold">
              Policies
            </h2>
            {policies.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                Enter your sponsor email or Stellar address and load your policies.
              </p>
            ) : (
              <div data-testid="insurance-policy-list" className="grid gap-3 md:grid-cols-2">
                {policies.map((policy) => (
                  <article key={policy.id} className="rounded-xl border p-4 text-sm">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <p className="font-semibold">{policy.plotName}</p>
                        <p className="text-muted-foreground">{policy.id}</p>
                      </div>
                      <Badge variant={policy.status === 'active' ? 'success' : 'secondary'}>
                        {policy.status}
                      </Badge>
                    </div>
                    <dl className="mt-3 grid grid-cols-2 gap-2">
                      <div>
                        <dt className="text-muted-foreground">Coverage</dt>
                        <dd>{usd.format(policy.coverageAmountUsd)}</dd>
                      </div>
                      <div>
                        <dt className="text-muted-foreground">Guaranteed payout</dt>
                        <dd>{usd.format(policy.guaranteedPayoutUsd)}</dd>
                      </div>
                      <div>
                        <dt className="text-muted-foreground">Premium paid</dt>
                        <dd>{usdPrecise.format(policy.premiumPaidUsd)}</dd>
                      </div>
                      <div>
                        <dt className="text-muted-foreground">Expires</dt>
                        <dd>{new Date(policy.expiresAt).toLocaleDateString()}</dd>
                      </div>
                    </dl>
                  </article>
                ))}
              </div>
            )}
          </section>

          <section className="space-y-4" aria-labelledby="insurance-claim-form-heading">
            <h2 id="insurance-claim-form-heading" className="text-lg font-semibold">
              File a documented loss claim
            </h2>
            {activePolicies.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                An active policy is required before a claim can be filed.
              </p>
            ) : (
              <div className="grid gap-4 md:grid-cols-2">
                <div className="space-y-2">
                  <label htmlFor="insurance-claim-policy" className="text-sm font-medium">
                    Policy
                  </label>
                  <Select
                    id="insurance-claim-policy"
                    value={claimPolicyId}
                    onChange={(event) => setClaimPolicyId(event.target.value)}
                  >
                    {activePolicies.map((policy) => (
                      <option key={policy.id} value={policy.id}>
                        {policy.id} — {policy.plotName}
                      </option>
                    ))}
                  </Select>
                </div>
                <div className="space-y-2">
                  <label htmlFor="insurance-loss-type" className="text-sm font-medium">
                    Loss type
                  </label>
                  <Select
                    id="insurance-loss-type"
                    value={lossType}
                    onChange={(event) => setLossType(event.target.value as LossType)}
                  >
                    {LOSS_TYPE_OPTIONS.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </Select>
                </div>
                <div className="space-y-2">
                  <label htmlFor="insurance-incident-date" className="text-sm font-medium">
                    Incident date
                  </label>
                  <Input
                    id="insurance-incident-date"
                    type="date"
                    max={todayIso()}
                    value={incidentDate}
                    onChange={(event) => setIncidentDate(event.target.value)}
                  />
                </div>
                <div className="space-y-2">
                  <label htmlFor="insurance-evidence-name" className="text-sm font-medium">
                    Supporting document name
                  </label>
                  <Input
                    id="insurance-evidence-name"
                    value={evidenceName}
                    onChange={(event) => setEvidenceName(event.target.value)}
                    placeholder="field-inspection-2026-05.pdf"
                  />
                </div>
                <div className="space-y-2 md:col-span-2">
                  <label htmlFor="insurance-evidence-url" className="text-sm font-medium">
                    Supporting document URL
                  </label>
                  <Input
                    id="insurance-evidence-url"
                    type="url"
                    value={evidenceUrl}
                    onChange={(event) => setEvidenceUrl(event.target.value)}
                    placeholder="https://…"
                  />
                </div>
                <div className="space-y-2 md:col-span-2">
                  <label htmlFor="insurance-description" className="text-sm font-medium">
                    What happened?
                  </label>
                  <Textarea
                    id="insurance-description"
                    value={description}
                    onChange={(event) => setDescription(event.target.value)}
                    placeholder="Describe the loss, the affected area and how the attached document supports the claim."
                  />
                </div>
                <div className="md:col-span-2">
                  <Button
                    type="button"
                    stellar="accent"
                    onClick={fileClaim}
                    disabled={busy === 'claim'}
                  >
                    {busy === 'claim' ? (
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    ) : (
                      <FileCheck2 className="mr-2 h-4 w-4" />
                    )}
                    Submit loss claim
                  </Button>
                </div>
              </div>
            )}
          </section>

          <section className="space-y-3" aria-labelledby="insurance-claims-heading">
            <h2 id="insurance-claims-heading" className="text-lg font-semibold">
              Claim payout status
            </h2>
            {claims.length === 0 ? (
              <p className="text-sm text-muted-foreground">No claims filed yet.</p>
            ) : (
              <div data-testid="insurance-claim-list" className="space-y-3">
                {claims.map((claim) => (
                  <article key={claim.id} className="rounded-xl border p-4 text-sm">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <p className="font-semibold">
                          {claim.id} · {claim.plotName}
                        </p>
                        <p className="text-muted-foreground">
                          {claim.lossType.replace(/_/g, ' ')} · incident {claim.incidentDate}
                        </p>
                      </div>
                      <Badge variant={CLAIM_STATUS_VARIANTS[claim.status]}>
                        {CLAIM_STATUS_LABELS[claim.status]}
                      </Badge>
                    </div>
                    <p className="mt-2 text-muted-foreground">{claim.description}</p>
                    <p className="mt-2">
                      Payout:{' '}
                      <span className="font-medium">
                        {claim.status === 'paid'
                          ? usdPrecise.format(claim.payoutAmountUsd)
                          : claim.status === 'approved'
                            ? 'Approved — payout queued'
                            : 'Pending adjudication'}
                      </span>
                    </p>
                    {claim.reviewerNote && (
                      <p className="mt-1 text-muted-foreground">Reviewer: {claim.reviewerNote}</p>
                    )}
                    <p className="mt-2 text-xs text-muted-foreground">
                      Documents:{' '}
                      {claim.evidence.map((document) => document.fileName).join(', ') || '—'}
                    </p>
                  </article>
                ))}
              </div>
            )}
          </section>
        </CardContent>
      </Card>
    </div>
  );
}

export default CarbonInsurancePortal;
