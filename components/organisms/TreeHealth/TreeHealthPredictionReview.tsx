'use client';

import { useState } from 'react';
import { Activity, Loader2, RefreshCw } from 'lucide-react';
import type {
  TreeHealthIssue,
  TreeHealthPredictionReviewItem,
} from '@/lib/tree-health/image-prediction';

interface AccuracySummary {
  reviewed: number;
  correct: number;
  accuracy: number | null;
}

const ISSUE_LABELS: Record<TreeHealthIssue, string> = {
  pest_damage: 'Pest damage',
  drought_stress: 'Drought stress',
  disease: 'Disease',
  healthy: 'No visible issue',
};

export function TreeHealthPredictionReview() {
  const [token, setToken] = useState('');
  const [reviewer, setReviewer] = useState('');
  const [predictions, setPredictions] = useState<TreeHealthPredictionReviewItem[]>([]);
  const [accuracy, setAccuracy] = useState<AccuracySummary | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  async function refresh() {
    setError(null);
    setMessage(null);
    setLoading(true);
    try {
      const response = await fetch('/api/field-team/tree-health-predictions', {
        headers: { Authorization: `Bearer ${token}` },
        cache: 'no-store',
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? 'Could not load prediction reviews.');
      setPredictions(result.predictions);
      setAccuracy(result.accuracy);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not load prediction reviews.');
    } finally {
      setLoading(false);
    }
  }

  async function submitCorrection(
    item: TreeHealthPredictionReviewItem,
    correction: TreeHealthIssue
  ) {
    if (!reviewer.trim()) {
      setError('Enter your name before saving a field correction.');
      return;
    }
    setError(null);
    setMessage(null);
    setLoading(true);
    try {
      const response = await fetch(
        `/api/field-team/tree-health-predictions/${encodeURIComponent(item.id)}`,
        {
          method: 'PATCH',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ treeId: item.treeId, reviewer: reviewer.trim(), correction }),
        }
      );
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? 'Could not save field correction.');
      setPredictions((current) => current.filter((prediction) => prediction.id !== item.id));
      await refresh();
      setMessage('Field correction saved and added to model accuracy reporting.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save field correction.');
    } finally {
      setLoading(false);
    }
  }

  async function exportCorrections() {
    setError(null);
    try {
      const response = await fetch('/api/field-team/tree-health-predictions/training-export', {
        headers: { Authorization: `Bearer ${token}` },
        cache: 'no-store',
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? 'Could not export model corrections.');
      const blob = new Blob([JSON.stringify(result, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'tree-health-training-corrections.json';
      link.click();
      URL.revokeObjectURL(url);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not export model corrections.');
    }
  }

  return (
    <section
      aria-labelledby="health-ai-review-heading"
      className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6"
    >
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2
            id="health-ai-review-heading"
            className="flex items-center gap-2 text-base font-semibold text-slate-900"
          >
            <Activity className="h-4 w-4 text-emerald-700" aria-hidden />
            Photo health predictions
          </h2>
          <p className="mt-1 text-sm text-slate-600">
            Review model flags from monthly tree photos and record the field team’s label.
          </p>
        </div>
        <button
          type="button"
          onClick={refresh}
          disabled={loading || !token.trim()}
          className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-slate-300 px-3 text-sm font-medium disabled:opacity-50"
        >
          {loading ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
          ) : (
            <RefreshCw className="h-4 w-4" aria-hidden />
          )}
          Load review queue
        </button>
      </header>

      <div className="grid gap-3 sm:grid-cols-2">
        <label className="space-y-1 text-sm font-medium text-slate-700">
          Field team access token
          <input
            type="password"
            autoComplete="off"
            value={token}
            onChange={(event) => setToken(event.target.value)}
            className="min-h-11 w-full rounded-lg border border-slate-300 px-3"
          />
        </label>
        <label className="space-y-1 text-sm font-medium text-slate-700">
          Reviewer name
          <input
            value={reviewer}
            onChange={(event) => setReviewer(event.target.value)}
            maxLength={100}
            className="min-h-11 w-full rounded-lg border border-slate-300 px-3"
          />
        </label>
      </div>

      {error ? (
        <p role="alert" className="text-sm text-rose-700">
          {error}
        </p>
      ) : null}
      {message ? (
        <p role="status" className="text-sm text-emerald-700">
          {message}
        </p>
      ) : null}
      {accuracy ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-slate-50 p-3 text-sm text-slate-700">
          <p role="status">
            Reviewed model accuracy:{' '}
            <strong>
              {accuracy.accuracy === null ? 'Not available yet' : `${accuracy.accuracy}%`}
            </strong>{' '}
            ({accuracy.correct} correct of {accuracy.reviewed} reviewed predictions)
          </p>
          <button
            type="button"
            onClick={exportCorrections}
            disabled={!token.trim()}
            className="min-h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm font-medium disabled:opacity-50"
          >
            Export corrections for retraining
          </button>
        </div>
      ) : null}

      {predictions.length ? (
        <ul aria-label="Tree health predictions needing review" className="space-y-3">
          {predictions.map((item) => (
            <li
              key={item.id}
              className="grid gap-3 rounded-xl border border-amber-300 bg-amber-50/50 p-3 sm:grid-cols-[5rem_1fr_auto] sm:items-center"
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={item.imageUrl}
                alt={`Field photo for tree ${item.treeId}`}
                className="h-20 w-20 rounded-lg object-cover"
                loading="lazy"
              />
              <div>
                <p className="font-semibold text-slate-900">Tree {item.treeId}</p>
                <p className="text-sm text-slate-700">
                  Model result:{' '}
                  {item.predictedIssue
                    ? ISSUE_LABELS[item.predictedIssue]
                    : 'No confident issue label'}
                  {item.confidence !== null ? ` · ${item.confidence}% confidence` : ''}
                </p>
                <p className="text-xs text-slate-500">
                  Model {item.modelVersion ?? 'version unavailable'}
                </p>
              </div>
              <label className="space-y-1 text-sm font-medium text-slate-700">
                Field correction
                <select
                  aria-label={`Field correction for tree ${item.treeId}`}
                  defaultValue={item.predictedIssue ?? 'healthy'}
                  disabled={loading || !token.trim()}
                  onChange={(event) =>
                    void submitCorrection(item, event.target.value as TreeHealthIssue)
                  }
                  className="min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3"
                >
                  {Object.entries(ISSUE_LABELS).map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
            </li>
          ))}
        </ul>
      ) : accuracy ? (
        <p role="status" className="text-sm text-slate-600">
          No image predictions are waiting for review.
        </p>
      ) : null}
    </section>
  );
}
