'use client';

import { useCallback, useEffect, useState } from 'react';
import { AlertCircle, CalendarClock, CheckCircle2, Save } from 'lucide-react';
import {
  DEFAULT_SEASONAL_UPDATE_FREQUENCY,
  SEASONAL_UPDATE_FREQUENCIES,
  SEASONAL_UPDATE_FREQUENCY_META,
  seasonalUpdatePreferenceSchema,
  type SeasonalUpdateFrequency,
} from '@/lib/sponsorship/seasonal-update-schema';

interface StatusBanner {
  type: 'success' | 'error';
  message: string;
}

interface SeasonalUpdateSettingsProps {
  /** Sponsor account email that receives the updates. */
  email: string;
}

/**
 * Account-settings control for seasonal tree update emails (#1628): choose the
 * cadence, or opt out entirely.
 */
export default function SeasonalUpdateSettings({ email }: SeasonalUpdateSettingsProps) {
  const [frequency, setFrequency] = useState<SeasonalUpdateFrequency>(
    DEFAULT_SEASONAL_UPDATE_FREQUENCY
  );
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState<StatusBanner | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch(
        `/api/sponsor/seasonal-updates/preferences?email=${encodeURIComponent(email)}`,
        { cache: 'no-store' }
      );
      if (!response.ok) {
        throw new Error(`Failed to load seasonal update preferences (${response.status})`);
      }
      const payload = (await response.json()) as {
        preference?: { frequency?: unknown };
      };
      const parsed = seasonalUpdatePreferenceSchema.safeParse({
        frequency: payload.preference?.frequency,
      });
      setFrequency(parsed.success ? parsed.data.frequency : DEFAULT_SEASONAL_UPDATE_FREQUENCY);
    } catch (error) {
      console.warn(
        '[SeasonalUpdateSettings] Falling back to the default seasonal update cadence:',
        error
      );
      setFrequency(DEFAULT_SEASONAL_UPDATE_FREQUENCY);
    } finally {
      setLoading(false);
    }
  }, [email]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSave = async () => {
    setSaving(true);
    setStatus(null);
    try {
      const response = await fetch('/api/sponsor/seasonal-updates/preferences', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, frequency }),
      });
      if (!response.ok) {
        const body = (await response.json().catch(() => ({}))) as {
          error?: string;
        };
        throw new Error(body.error || `Save failed (${response.status})`);
      }
      const payload = (await response.json()) as {
        preference?: { frequency?: SeasonalUpdateFrequency };
      };
      if (payload.preference?.frequency) {
        setFrequency(payload.preference.frequency);
      }
      setStatus({
        type: 'success',
        message:
          frequency === 'off'
            ? 'Seasonal tree update emails turned off.'
            : `Seasonal tree update cadence saved: ${SEASONAL_UPDATE_FREQUENCY_META[frequency].label.toLowerCase()}.`,
      });
    } catch (error) {
      setStatus({
        type: 'error',
        message:
          error instanceof Error ? error.message : 'Could not save seasonal update preferences.',
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <section
      id="seasonal-updates"
      aria-labelledby="seasonal-updates-heading"
      data-testid="seasonal-update-settings"
      className="space-y-4 rounded-xl border bg-card p-6"
    >
      <div className="flex items-start gap-2">
        <CalendarClock className="mt-0.5 h-4 w-4 text-emerald-600" aria-hidden="true" />
        <div>
          <h2 id="seasonal-updates-heading" className="text-base font-semibold text-foreground">
            Seasonal Tree Updates
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Field teams report on your trees every season. Choose how often we email you their
            latest photo, growth stage and health status, or opt out entirely.
          </p>
        </div>
      </div>

      {status ? (
        <div
          role={status.type === 'error' ? 'alert' : 'status'}
          data-testid="seasonal-update-status"
          className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-sm ${
            status.type === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200'
              : 'border-red-200 bg-red-50 text-red-900 dark:border-red-900 dark:bg-red-950/40 dark:text-red-200'
          }`}
        >
          {status.type === 'success' ? (
            <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
          ) : (
            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
          )}
          <span>{status.message}</span>
        </div>
      ) : null}

      <fieldset disabled={loading || saving} className="space-y-2">
        <legend className="sr-only">Seasonal tree update frequency</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {SEASONAL_UPDATE_FREQUENCIES.map((option) => {
            const meta = SEASONAL_UPDATE_FREQUENCY_META[option];
            return (
              <label
                key={option}
                className={`flex cursor-pointer items-start gap-3 rounded-lg border p-3 text-sm transition ${
                  frequency === option
                    ? 'border-emerald-500/60 bg-emerald-50/40 dark:bg-emerald-950/20'
                    : 'hover:bg-muted/40'
                }`}
              >
                <input
                  type="radio"
                  name="seasonal-update-frequency"
                  value={option}
                  checked={frequency === option}
                  onChange={() => setFrequency(option)}
                  className="mt-1 h-4 w-4 border-muted-foreground text-emerald-600 focus:ring-emerald-500"
                />
                <span className="min-w-0 flex-1">
                  <span className="block font-medium text-foreground">{meta.label}</span>
                  <span className="mt-0.5 block text-xs text-muted-foreground">
                    {meta.description}
                  </span>
                </span>
              </label>
            );
          })}
        </div>
      </fieldset>

      <div className="flex justify-end">
        <button
          type="button"
          onClick={() => void handleSave()}
          disabled={loading || saving}
          className="inline-flex items-center gap-2 rounded-lg border border-emerald-600/30 bg-emerald-50 px-4 py-2 text-xs font-medium text-emerald-800 transition hover:bg-emerald-100 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-emerald-950/40 dark:text-emerald-300"
        >
          <Save className="h-3.5 w-3.5" aria-hidden="true" />
          {saving ? 'Saving...' : 'Save Seasonal Update Preferences'}
        </button>
      </div>
    </section>
  );
}
