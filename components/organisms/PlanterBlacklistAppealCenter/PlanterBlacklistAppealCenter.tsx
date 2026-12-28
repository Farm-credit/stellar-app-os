'use client';

import { useCallback, useEffect, useState, type ChangeEvent } from 'react';
import { AlertTriangle, CheckCircle2, FileText, ShieldAlert, Upload } from 'lucide-react';
import { Button } from '@/components/atoms/Button';
import { Input } from '@/components/atoms/Input';
import { Text } from '@/components/atoms/Text';
import { Textarea } from '@/components/atoms/Textarea';
import type {
  AppealEvidence,
  BlacklistAppeal,
  BlacklistStatusResult,
} from '@/lib/planter-blacklist/types';

const APPEAL_STATUS_STYLES: Record<BlacklistAppeal['status'], string> = {
  pending: 'border-amber-500/30 bg-amber-500/10 text-amber-700',
  under_review: 'border-stellar-blue/30 bg-stellar-blue/10 text-stellar-blue',
  reinstated: 'border-stellar-green/30 bg-stellar-green/10 text-stellar-green',
  upheld: 'border-red-500/30 bg-red-500/10 text-red-600',
  withdrawn: 'border-border bg-muted text-muted-foreground',
};

export interface PlanterBlacklistAppealCenterProps {
  initialAddress?: string;
}

export function PlanterBlacklistAppealCenter({
  initialAddress,
}: PlanterBlacklistAppealCenterProps) {
  const [address, setAddress] = useState(initialAddress ?? '');
  const [status, setStatus] = useState<BlacklistStatusResult | null>(null);
  const [checking, setChecking] = useState(false);
  const [statement, setStatement] = useState('');
  const [evidence, setEvidence] = useState<AppealEvidence[]>([]);
  const [uploading, setUploading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  useEffect(() => {
    if (initialAddress) return;
    if (typeof window === 'undefined') return;
    const fromQuery = new URLSearchParams(window.location.search).get('address');
    if (fromQuery) setAddress(fromQuery);
  }, [initialAddress]);

  const checkStatus = useCallback(async (targetAddress: string) => {
    setChecking(true);
    setError(null);
    setFeedback(null);
    try {
      const res = await fetch(
        `/api/planter-blacklist/status?address=${encodeURIComponent(targetAddress.trim())}`,
        { cache: 'no-store' }
      );
      const data = (await res.json()) as BlacklistStatusResult & { error?: string };
      if (!res.ok) throw new Error(data.error ?? 'Unable to check blacklist status');
      setStatus(data);
    } catch (err) {
      setStatus(null);
      setError(err instanceof Error ? err.message : 'Unable to check blacklist status');
    } finally {
      setChecking(false);
    }
  }, []);

  const handleUpload = async (file: File) => {
    setUploading(true);
    setError(null);
    try {
      const form = new FormData();
      form.append('file', file);
      const res = await fetch('/api/planter-blacklist/evidence', {
        method: 'POST',
        body: form,
      });
      const data = (await res.json()) as { evidence?: AppealEvidence; error?: string };
      if (!res.ok || !data.evidence) {
        throw new Error(data.error ?? 'Evidence upload failed');
      }
      setEvidence((prev) => [...prev, data.evidence!]);
      setFeedback(`Uploaded ${data.evidence.filename}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Evidence upload failed');
    } finally {
      setUploading(false);
    }
  };

  const handleSubmitAppeal = async () => {
    if (!status) return;
    setSubmitting(true);
    setError(null);
    setFeedback(null);
    try {
      const res = await fetch('/api/planter-blacklist/appeals', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          address: status.address,
          statement,
          evidenceIds: evidence.map((e) => e.id),
        }),
      });
      const data = (await res.json()) as {
        success?: boolean;
        appeal?: BlacklistAppeal;
        message?: string;
        error?: string;
      };
      if (!res.ok || !data.success) throw new Error(data.error ?? 'Appeal submission failed');
      setFeedback(data.message ?? 'Appeal submitted');
      setStatement('');
      setEvidence([]);
      await checkStatus(status.address);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Appeal submission failed');
    } finally {
      setSubmitting(false);
    }
  };

  const latestAppeal = status?.latestAppeal ?? null;

  return (
    <section className="mx-auto max-w-3xl space-y-6 p-4 sm:p-6">
      <header className="space-y-1">
        <Text as="h1" variant="h2">
          Planter blacklist status &amp; appeals
        </Text>
        <Text variant="muted">
          Check whether a Stellar address is flagged by governance and submit an appeal with
          supporting evidence if you believe the flag was applied mistakenly.
        </Text>
      </header>

      <form
        className="flex flex-col gap-3 rounded-2xl border border-border bg-card p-4 sm:flex-row"
        onSubmit={(e) => {
          e.preventDefault();
          if (address.trim()) void checkStatus(address);
        }}
      >
        <Input
          value={address}
          onChange={(e) => setAddress(e.target.value)}
          placeholder="Stellar public key (G...)"
          aria-label="Stellar address"
          className="flex-1"
        />
        <Button type="submit" disabled={checking || !address.trim()}>
          {checking ? 'Checking…' : 'Check status'}
        </Button>
      </form>

      {error && (
        <p
          role="alert"
          className="rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-600"
        >
          {error}
        </p>
      )}
      {feedback && (
        <p
          role="status"
          className="flex items-center gap-2 rounded-lg border border-stellar-green/30 bg-stellar-green/10 p-3 text-sm text-stellar-green"
        >
          <CheckCircle2 className="h-4 w-4" /> {feedback}
        </p>
      )}

      {status && (
        <div className="space-y-5">
          {status.blacklisted ? (
            <div className="space-y-4 rounded-2xl border border-red-500/30 bg-red-500/5 p-5">
              <div className="flex items-start gap-3">
                <ShieldAlert className="mt-0.5 h-6 w-6 shrink-0 text-red-600" />
                <div className="space-y-1">
                  <Text as="h2" variant="h4">
                    This address is flagged
                  </Text>
                  <Text variant="muted">
                    Blacklisted addresses are blocked from new escrow disbursements and payouts
                    until governance reinstates them.
                  </Text>
                </div>
              </div>

              {status.flag && (
                <dl className="grid gap-2 rounded-xl bg-card p-4 text-sm sm:grid-cols-2">
                  <div>
                    <dt className="text-muted-foreground">Reason code</dt>
                    <dd className="font-semibold">{status.reasonCode}</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Reason</dt>
                    <dd className="font-medium">{status.reasonLabel}</dd>
                  </div>
                  <div className="sm:col-span-2">
                    <dt className="text-muted-foreground">Details</dt>
                    <dd>{status.reasonDescription}</dd>
                  </div>
                  {status.flag.reasonDetails && (
                    <div className="sm:col-span-2">
                      <dt className="text-muted-foreground">Case notes</dt>
                      <dd>{status.flag.reasonDetails}</dd>
                    </div>
                  )}
                  <div>
                    <dt className="text-muted-foreground">Flagged at</dt>
                    <dd>{new Date(status.flag.blacklistedAt).toLocaleString()}</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Flag ID</dt>
                    <dd className="font-mono text-xs">{status.flag.id}</dd>
                  </div>
                </dl>
              )}

              {status.onChain.configured && (
                <p className="text-xs text-muted-foreground">
                  On-chain contract check:{' '}
                  {status.onChain.checked
                    ? status.onChain.blacklisted
                      ? 'blacklisted on-chain'
                      : 'not blacklisted on-chain'
                    : `unavailable (${status.onChain.error ?? 'RPC error'})`}
                </p>
              )}

              {status.appealGuidance && (
                <div className="rounded-xl border border-border bg-card p-4">
                  <Text as="h3" variant="label">
                    Appeal guidance
                  </Text>
                  <p className="mt-1 text-sm">{status.appealGuidance}</p>
                </div>
              )}

              {status.canAppeal ? (
                <div className="space-y-3 rounded-xl border border-border bg-card p-4">
                  <Text as="h3" variant="h4">
                    Submit an appeal
                  </Text>
                  <Textarea
                    value={statement}
                    onChange={(e: ChangeEvent<HTMLTextAreaElement>) =>
                      setStatement(e.target.value)
                    }
                    rows={5}
                    placeholder="Explain why this flag was applied in error and reference the evidence you are attaching..."
                    aria-label="Appeal statement"
                  />
                  <div className="space-y-2">
                    <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm hover:bg-muted">
                      <Upload className="h-4 w-4" />
                      {uploading ? 'Uploading…' : 'Upload supporting evidence (PDF, PNG, JPG, WebP)'}
                      <input
                        type="file"
                        className="sr-only"
                        accept="application/pdf,image/png,image/jpeg,image/webp"
                        disabled={uploading || evidence.length >= 5}
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (file) void handleUpload(file);
                          e.target.value = '';
                        }}
                      />
                    </label>
                    <Text variant="muted">
                      Up to 5 files, 10MB each. SHA-256 hashes are recorded for integrity.
                    </Text>
                    {evidence.length > 0 && (
                      <ul className="space-y-1 text-sm">
                        {evidence.map((item) => (
                          <li key={item.id} className="flex items-center gap-2">
                            <FileText className="h-4 w-4" />
                            {item.filename} ({Math.ceil(item.size / 1024)} KB)
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                  <Button
                    type="button"
                    disabled={submitting || statement.trim().length < 20}
                    onClick={() => void handleSubmitAppeal()}
                  >
                    {submitting ? 'Submitting…' : 'Submit appeal'}
                  </Button>
                </div>
              ) : status.activeAppeal ? (
                <p className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-800">
                  Appeal {status.activeAppeal.id} is currently{' '}
                  {status.activeAppeal.status.replace('_', ' ')}. You will be notified once
                  governance reviews it.
                </p>
              ) : null}
            </div>
          ) : (
            <div className="flex items-start gap-3 rounded-2xl border border-stellar-green/30 bg-stellar-green/10 p-5">
              <CheckCircle2 className="mt-0.5 h-6 w-6 shrink-0 text-stellar-green" />
              <div>
                <Text as="h2" variant="h4">
                  No active blacklist flag
                </Text>
                <Text variant="muted">
                  This address is not flagged and is eligible for escrow disbursements and
                  payouts.
                </Text>
              </div>
            </div>
          )}

          {latestAppeal && (
            <div className="space-y-3 rounded-2xl border border-border bg-card p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Text as="h3" variant="h4">
                  Latest appeal
                </Text>
                <span
                  className={`rounded-full border px-3 py-1 text-xs font-semibold ${APPEAL_STATUS_STYLES[latestAppeal.status]}`}
                >
                  {latestAppeal.status.replace('_', ' ')}
                </span>
              </div>
              <p className="text-sm">{latestAppeal.statement}</p>
              {latestAppeal.reviewNotes && (
                <p className="rounded-lg bg-muted p-3 text-sm">
                  Reviewer notes: {latestAppeal.reviewNotes}
                </p>
              )}
              {latestAppeal.decisionTxHash && (
                <p className="break-all font-mono text-xs text-muted-foreground">
                  On-chain decision proof: {latestAppeal.decisionTxHash}
                </p>
              )}
              {latestAppeal.evidence.length > 0 && (
                <ul className="space-y-1 text-sm">
                  {latestAppeal.evidence.map((item) => (
                    <li key={item.id} className="flex items-center gap-2">
                      <FileText className="h-4 w-4" /> {item.filename}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {!status.blacklisted && status.latestAppeal?.status === 'reinstated' && (
            <p className="flex items-center gap-2 text-sm text-stellar-green">
              <AlertTriangle className="h-4 w-4" /> Your appeal was approved and the flag has
              been reinstated.
            </p>
          )}
        </div>
      )}
    </section>
  );
}

export default PlanterBlacklistAppealCenter;
