'use client';

import { useCallback, useEffect, useState, type ChangeEvent } from 'react';
import { CheckCircle2, FileText, RefreshCw, ShieldAlert } from 'lucide-react';
import { Button } from '@/components/atoms/Button';
import { Input } from '@/components/atoms/Input';
import { Text } from '@/components/atoms/Text';
import { Textarea } from '@/components/atoms/Textarea';
import type { AppealStatus, BlacklistAppeal, BlacklistFlag } from '@/lib/planter-blacklist/types';

interface AdminAppealItem extends BlacklistAppeal {
  flag: BlacklistFlag | null;
}

interface AdminAppealsResponse {
  appeals: AdminAppealItem[];
  summary: {
    total: number;
    pending: number;
    underReview: number;
    reinstated: number;
    upheld: number;
  };
}

interface DraftDecision {
  decision: 'reinstate' | 'uphold';
  txHash: string;
  reviewerAddress: string;
  notes: string;
}

const STATUS_STYLES: Record<AppealStatus, string> = {
  pending: 'border-amber-500/30 bg-amber-500/10 text-amber-700',
  under_review: 'border-stellar-blue/30 bg-stellar-blue/10 text-stellar-blue',
  reinstated: 'border-stellar-green/30 bg-stellar-green/10 text-stellar-green',
  upheld: 'border-red-500/30 bg-red-500/10 text-red-600',
  withdrawn: 'border-border bg-muted text-muted-foreground',
};

export function AdminBlacklistAppeals() {
  const [appeals, setAppeals] = useState<AdminAppealItem[]>([]);
  const [summary, setSummary] = useState({
    total: 0,
    pending: 0,
    underReview: 0,
    reinstated: 0,
    upheld: 0,
  });
  const [statusFilter, setStatusFilter] = useState<AppealStatus | 'all'>('all');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [submittingId, setSubmittingId] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, DraftDecision>>({});

  const loadAppeals = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (statusFilter !== 'all') params.set('status', statusFilter);
      if (search.trim()) params.set('search', search.trim());
      const res = await fetch(`/api/admin/blacklist-appeals?${params.toString()}`, {
        cache: 'no-store',
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error ?? `Request failed (${res.status})`);
      }
      const data = (await res.json()) as AdminAppealsResponse;
      setAppeals(data.appeals);
      setSummary(data.summary);
      setDrafts((prev) => {
        const next = { ...prev };
        for (const appeal of data.appeals) {
          if (!next[appeal.id]) {
            next[appeal.id] = {
              decision: 'uphold',
              txHash: '',
              reviewerAddress: '',
              notes: '',
            };
          }
        }
        return next;
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load blacklist appeals');
    } finally {
      setLoading(false);
    }
  }, [statusFilter, search]);

  useEffect(() => {
    void loadAppeals();
  }, [loadAppeals]);

  const updateDraft = (id: string, patch: Partial<DraftDecision>) => {
    setDrafts((prev) => ({
      ...prev,
      [id]: {
        decision: prev[id]?.decision ?? 'uphold',
        txHash: prev[id]?.txHash ?? '',
        reviewerAddress: prev[id]?.reviewerAddress ?? '',
        notes: prev[id]?.notes ?? '',
        ...patch,
      },
    }));
  };

  const submitDecision = async (appeal: AdminAppealItem) => {
    const draft = drafts[appeal.id];
    if (!draft) return;
    setSubmittingId(appeal.id);
    setError(null);
    setFeedback(null);
    try {
      const res = await fetch(`/api/admin/blacklist-appeals/${appeal.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          decision: draft.decision,
          txHash: draft.txHash.trim(),
          reviewerAddress: draft.reviewerAddress.trim(),
          notes: draft.notes.trim() || undefined,
        }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        success?: boolean;
        error?: string;
        message?: string;
      };
      if (!res.ok || !body.success) {
        throw new Error(body.error ?? 'Failed to record decision');
      }
      setFeedback(body.message ?? 'Decision recorded');
      await loadAppeals();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to record decision');
    } finally {
      setSubmittingId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-gray-900">
            Planter Blacklist Appeals
          </h1>
          <p className="text-sm text-gray-600">
            Review appeals from flagged planters and reinstate or uphold flags with an on-chain
            transaction proof.
          </p>
        </div>
        <Button type="button" variant="outline" onClick={() => void loadAppeals()} disabled={loading}>
          <RefreshCw className={`mr-2 h-4 w-4 ${loading ? 'animate-spin' : ''}`} /> Refresh
        </Button>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        {[
          ['Total', summary.total],
          ['Pending', summary.pending],
          ['Under review', summary.underReview],
          ['Reinstated', summary.reinstated],
          ['Upheld', summary.upheld],
        ].map(([label, value]) => (
          <div key={String(label)} className="rounded-xl border bg-card p-4">
            <p className="text-xs uppercase tracking-wide text-muted-foreground">{label}</p>
            <p className="text-2xl font-semibold">{value}</p>
          </div>
        ))}
      </div>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <Input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search by address, statement, or appeal id..."
          aria-label="Search appeals"
          className="flex-1"
        />
        <div className="flex flex-wrap gap-2">
          {(['all', 'pending', 'under_review', 'reinstated', 'upheld'] as const).map((status) => (
            <Button
              key={status}
              type="button"
              size="sm"
              variant={statusFilter === status ? 'default' : 'outline'}
              onClick={() => setStatusFilter(status)}
            >
              {status === 'all' ? 'All' : status.replace('_', ' ')}
            </Button>
          ))}
        </div>
      </div>

      {error && (
        <p role="alert" className="rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-600">
          {error}
        </p>
      )}
      {feedback && (
        <p role="status" className="flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-sm text-emerald-700">
          <CheckCircle2 className="h-4 w-4" /> {feedback}
        </p>
      )}

      {loading ? (
        <Text variant="muted">Loading appeals…</Text>
      ) : appeals.length === 0 ? (
        <div className="rounded-xl border border-dashed p-8 text-center text-sm text-muted-foreground">
          No blacklist appeals match the current filters.
        </div>
      ) : (
        <div className="space-y-4">
          {appeals.map((appeal) => {
            const draft = drafts[appeal.id] ?? {
              decision: 'uphold',
              txHash: '',
              reviewerAddress: '',
              notes: '',
            };
            const open = appeal.status === 'pending' || appeal.status === 'under_review';
            return (
              <div key={appeal.id} className="space-y-4 rounded-2xl border bg-card p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <ShieldAlert className="h-4 w-4 text-red-500" />
                      <span className="font-mono text-sm">{appeal.stellarAddress}</span>
                    </div>
                    <p className="text-xs text-muted-foreground">
                      Flag {appeal.flagId} · Reason {appeal.reasonCode} · Appeal {appeal.id}
                    </p>
                  </div>
                  <span
                    className={`rounded-full border px-3 py-1 text-xs font-semibold ${STATUS_STYLES[appeal.status]}`}
                  >
                    {appeal.status.replace('_', ' ')}
                  </span>
                </div>

                <div className="rounded-lg bg-muted p-3 text-sm">
                  <p className="mb-1 text-xs font-semibold uppercase text-muted-foreground">
                    Planter statement
                  </p>
                  {appeal.statement}
                </div>

                {appeal.flag?.reasonDetails && (
                  <p className="text-sm text-muted-foreground">
                    Original flag notes: {appeal.flag.reasonDetails}
                  </p>
                )}

                {appeal.evidence.length > 0 && (
                  <div>
                    <p className="mb-1 text-xs font-semibold uppercase text-muted-foreground">
                      Supporting evidence
                    </p>
                    <ul className="space-y-1 text-sm">
                      {appeal.evidence.map((ev) => (
                        <li key={ev.id}>
                          <a
                            href={`/api/admin/blacklist-appeals/evidence/${ev.id}`}
                            className="inline-flex items-center gap-2 text-stellar-blue hover:underline"
                          >
                            <FileText className="h-4 w-4" />
                            {ev.filename} ({Math.ceil(ev.size / 1024)} KB)
                          </a>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {open ? (
                  <div className="grid gap-3 rounded-xl border p-4 sm:grid-cols-2">
                    <label className="space-y-1 text-sm">
                      <span className="font-medium">Decision</span>
                      <select
                        className="w-full rounded-md border bg-background px-3 py-2"
                        value={draft.decision}
                        onChange={(e) =>
                          updateDraft(appeal.id, {
                            decision: e.target.value as 'reinstate' | 'uphold',
                          })
                        }
                      >
                        <option value="uphold">Uphold blacklist flag</option>
                        <option value="reinstate">Reinstate planter</option>
                      </select>
                    </label>
                    <label className="space-y-1 text-sm">
                      <span className="font-medium">Reviewer address / identity</span>
                      <Input
                        value={draft.reviewerAddress}
                        onChange={(e) => updateDraft(appeal.id, { reviewerAddress: e.target.value })}
                        placeholder="Governance reviewer address"
                      />
                    </label>
                    <label className="space-y-1 text-sm sm:col-span-2">
                      <span className="font-medium">On-chain transaction proof (64-char hex)</span>
                      <Input
                        value={draft.txHash}
                        onChange={(e) => updateDraft(appeal.id, { txHash: e.target.value })}
                        placeholder="Transaction hash of the governance blacklist/unblacklist call"
                        className="font-mono"
                      />
                    </label>
                    <label className="space-y-1 text-sm sm:col-span-2">
                      <span className="font-medium">Reviewer notes</span>
                      <Textarea
                        rows={3}
                        value={draft.notes}
                        onChange={(e: ChangeEvent<HTMLTextAreaElement>) =>
                          updateDraft(appeal.id, { notes: e.target.value })
                        }
                        placeholder="Reasoning for the decision..."
                      />
                    </label>
                    <div className="sm:col-span-2">
                      <Button
                        type="button"
                        disabled={
                          submittingId === appeal.id ||
                          !draft.txHash.trim() ||
                          !draft.reviewerAddress.trim()
                        }
                        onClick={() => void submitDecision(appeal)}
                      >
                        {submittingId === appeal.id ? 'Recording…' : 'Record decision'}
                      </Button>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-1 text-sm text-muted-foreground">
                    {appeal.reviewNotes && <p>Reviewer notes: {appeal.reviewNotes}</p>}
                    {appeal.decisionTxHash && (
                      <p className="break-all font-mono text-xs">
                        On-chain proof: {appeal.decisionTxHash}
                      </p>
                    )}
                    {appeal.decidedAt && (
                      <p>Decided at {new Date(appeal.decidedAt).toLocaleString()}</p>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export default AdminBlacklistAppeals;
