'use client';

/**
 * Admin CMS for the monthly forest health newsletter (#1703).
 * Compose editions, preview them with a sample personalised section, and
 * schedule them for the worker to send to opted-in sponsors.
 */
import { useCallback, useEffect, useState } from 'react';
import type {
  ForestHealthNewsletter,
  NewsletterContent,
  NewsletterStatus,
} from '@/lib/newsletter/forest-health/schema';

const API = '/api/admin/forest-newsletters';

type FormState = NewsletterContent;

function nextMonth(): string {
  const now = new Date();
  const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
  return next.toISOString().slice(0, 7);
}

const emptyForm = (): FormState => ({
  edition: nextMonth(),
  subject: '',
  platformNews: '',
  featuredStory: '',
  speciesSpotlight: '',
  conservationTip: '',
});

const SECTIONS: Array<{ key: keyof FormState; label: string; rows: number; hint: string }> = [
  { key: 'platformNews', label: 'Platform news', rows: 4, hint: 'Product updates and milestones.' },
  {
    key: 'featuredStory',
    label: 'Featured reforestation story',
    rows: 6,
    hint: 'A story from a project or community.',
  },
  { key: 'speciesSpotlight', label: 'Species spotlight', rows: 3, hint: 'One species in focus.' },
  { key: 'conservationTip', label: 'Conservation tip', rows: 3, hint: 'One practical tip.' },
];

const STATUS_STYLES: Record<NewsletterStatus, string> = {
  draft: 'bg-gray-100 text-gray-700',
  scheduled: 'bg-yellow-100 text-yellow-800',
  sending: 'bg-blue-100 text-blue-800',
  sent: 'bg-green-100 text-green-800',
};

function StatusBadge({ status }: { status: NewsletterStatus }) {
  return (
    <span
      className={`inline-block rounded-full px-2 py-0.5 text-xs font-medium ${STATUS_STYLES[status]}`}
    >
      {status.charAt(0).toUpperCase() + status.slice(1)}
    </span>
  );
}

/** ISO timestamp → value for an <input type="datetime-local"> in local time. */
function toLocalInput(iso: string | null): string {
  if (!iso) return '';
  const date = new Date(iso);
  const offset = date.getTimezoneOffset() * 60_000;
  return new Date(date.getTime() - offset).toISOString().slice(0, 16);
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
    cache: 'no-store',
  });
  if (response.status === 204) return undefined as T;
  const body = (await response.json().catch(() => ({}))) as { error?: string };
  if (!response.ok) throw new Error(body.error ?? `Request failed (${response.status})`);
  return body as T;
}

export default function AdminNewslettersPage() {
  const [newsletters, setNewsletters] = useState<ForestHealthNewsletter[]>([]);
  const [loading, setLoading] = useState(true);
  const [form, setForm] = useState<FormState>(emptyForm);
  const [editing, setEditing] = useState<ForestHealthNewsletter | null>(null);
  const [scheduleAt, setScheduleAt] = useState('');
  const [previewHtml, setPreviewHtml] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  const readOnly = editing !== null && (editing.status === 'sending' || editing.status === 'sent');

  const load = useCallback(async () => {
    try {
      const { newsletters: list } = await request<{ newsletters: ForestHealthNewsletter[] }>(API);
      setNewsletters(list);
    } catch (error) {
      setMessage({ kind: 'error', text: (error as Error).message });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const select = (newsletter: ForestHealthNewsletter | null) => {
    setEditing(newsletter);
    setForm(
      newsletter
        ? {
            edition: newsletter.edition,
            subject: newsletter.subject,
            platformNews: newsletter.platformNews,
            featuredStory: newsletter.featuredStory,
            speciesSpotlight: newsletter.speciesSpotlight,
            conservationTip: newsletter.conservationTip,
          }
        : emptyForm()
    );
    setScheduleAt(toLocalInput(newsletter?.scheduledFor ?? null));
    setPreviewHtml(null);
    setMessage(null);
  };

  const run = async (action: () => Promise<string>) => {
    setBusy(true);
    setMessage(null);
    try {
      setMessage({ kind: 'ok', text: await action() });
      await load();
    } catch (error) {
      setMessage({ kind: 'error', text: (error as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const save = async (): Promise<ForestHealthNewsletter> => {
    const { newsletter } = editing
      ? await request<{ newsletter: ForestHealthNewsletter }>(`${API}/${editing.id}`, {
          method: 'PUT',
          body: JSON.stringify(form),
        })
      : await request<{ newsletter: ForestHealthNewsletter }>(API, {
          method: 'POST',
          body: JSON.stringify(form),
        });
    setEditing(newsletter);
    return newsletter;
  };

  const handleSave = () => run(async () => (await save(), 'Saved.'));

  const handleSchedule = () =>
    run(async () => {
      if (!scheduleAt) throw new Error('Choose when the newsletter should be sent.');
      const when = new Date(scheduleAt);
      if (when.getTime() < Date.now() - 60_000) throw new Error('Choose a time in the future.');
      const saved = await save();
      const { newsletter } = await request<{ newsletter: ForestHealthNewsletter }>(
        `${API}/${saved.id}`,
        {
          method: 'PATCH',
          body: JSON.stringify({ action: 'schedule', scheduledFor: when.toISOString() }),
        }
      );
      setEditing(newsletter);
      return `Scheduled for ${when.toLocaleString()}.`;
    });

  const handleUnschedule = () =>
    run(async () => {
      if (!editing) return 'Nothing to unschedule.';
      const { newsletter } = await request<{ newsletter: ForestHealthNewsletter }>(
        `${API}/${editing.id}`,
        { method: 'PATCH', body: JSON.stringify({ action: 'unschedule' }) }
      );
      setEditing(newsletter);
      return 'Moved back to draft.';
    });

  const handleDelete = () =>
    run(async () => {
      if (!editing || !window.confirm(`Delete the ${editing.edition} edition?`)) return 'Kept.';
      await request(`${API}/${editing.id}`, { method: 'DELETE' });
      select(null);
      return 'Deleted.';
    });

  const handlePreview = () =>
    run(async () => {
      const { html } = await request<{ html: string }>(`${API}/preview`, {
        method: 'POST',
        body: JSON.stringify(form),
      });
      setPreviewHtml(html);
      return 'Preview updated with a sample sponsor.';
    });

  return (
    <div className="mx-auto max-w-6xl p-6">
      <header className="mb-6">
        <h1 className="text-2xl font-bold text-gray-900">Monthly Forest Health Newsletter</h1>
        <p className="mt-1 text-sm text-gray-600">
          Compose and schedule the monthly newsletter. It goes to every sponsor who opted in from
          their notification preferences, and each copy includes a personalised section with the
          sponsor&apos;s own tree updates.
        </p>
      </header>

      {message ? (
        <div
          role={message.kind === 'error' ? 'alert' : 'status'}
          className={`mb-4 rounded border px-3 py-2 text-sm ${
            message.kind === 'error'
              ? 'border-red-200 bg-red-50 text-red-800'
              : 'border-green-200 bg-green-50 text-green-800'
          }`}
        >
          {message.text}
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <section className="lg:col-span-1" aria-labelledby="editions-heading">
          <div className="mb-3 flex items-center justify-between">
            <h2 id="editions-heading" className="text-lg font-semibold text-gray-900">
              Editions
            </h2>
            <button
              type="button"
              onClick={() => select(null)}
              className="text-sm font-medium text-blue-600 hover:text-blue-800"
            >
              New edition
            </button>
          </div>
          {loading ? (
            <p className="text-sm text-gray-500">Loading…</p>
          ) : newsletters.length === 0 ? (
            <p className="text-sm text-gray-500">No editions yet.</p>
          ) : (
            <ul className="space-y-3">
              {newsletters.map((n) => (
                <li key={n.id}>
                  <button
                    type="button"
                    onClick={() => select(n)}
                    aria-current={editing?.id === n.id}
                    className={`w-full rounded-lg border bg-white p-3 text-left shadow-sm hover:border-blue-300 ${
                      editing?.id === n.id ? 'border-blue-400' : 'border-gray-200'
                    }`}
                  >
                    <span className="flex items-center justify-between">
                      <span className="font-medium text-gray-900">{n.edition}</span>
                      <StatusBadge status={n.status} />
                    </span>
                    <span className="mt-1 block truncate text-sm text-gray-600">{n.subject}</span>
                    {n.status === 'scheduled' && n.scheduledFor ? (
                      <span className="mt-1 block text-xs text-gray-500">
                        Sends {new Date(n.scheduledFor).toLocaleString()}
                      </span>
                    ) : null}
                    {n.status === 'sending' || n.status === 'sent' ? (
                      <span className="mt-1 block text-xs text-gray-500">
                        {n.sentCount}/{n.recipientCount} delivered
                        {n.failedCount ? ` · ${n.failedCount} failed` : ''}
                      </span>
                    ) : null}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="lg:col-span-2" aria-labelledby="composer-heading">
          <h2 id="composer-heading" className="mb-3 text-lg font-semibold text-gray-900">
            {editing ? `Edition ${editing.edition}` : 'New edition'}
            {editing ? (
              <span className="ml-2 align-middle">
                <StatusBadge status={editing.status} />
              </span>
            ) : null}
          </h2>
          <fieldset
            disabled={readOnly || busy}
            className="space-y-4 rounded-lg border border-gray-200 bg-white p-4 shadow-sm"
          >
            {readOnly ? (
              <p className="text-sm text-gray-600">
                This edition has been sent and can no longer be edited.
              </p>
            ) : null}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div>
                <label htmlFor="edition" className="block text-sm font-medium text-gray-700">
                  Edition month
                </label>
                <input
                  id="edition"
                  type="month"
                  required
                  value={form.edition}
                  onChange={(e) => setForm((f) => ({ ...f, edition: e.target.value }))}
                  className="mt-1 w-full rounded border border-gray-300 px-3 py-2 text-sm"
                />
              </div>
              <div className="sm:col-span-2">
                <label htmlFor="subject" className="block text-sm font-medium text-gray-700">
                  Email subject
                </label>
                <input
                  id="subject"
                  type="text"
                  required
                  maxLength={200}
                  value={form.subject}
                  onChange={(e) => setForm((f) => ({ ...f, subject: e.target.value }))}
                  className="mt-1 w-full rounded border border-gray-300 px-3 py-2 text-sm"
                />
              </div>
            </div>

            {SECTIONS.map(({ key, label, rows, hint }) => (
              <div key={key}>
                <label htmlFor={key} className="block text-sm font-medium text-gray-700">
                  {label}
                </label>
                <p className="text-xs text-gray-500">
                  {hint} Leave empty to omit. Separate paragraphs with a blank line.
                </p>
                <textarea
                  id={key}
                  rows={rows}
                  maxLength={5000}
                  value={form[key]}
                  onChange={(e) => setForm((f) => ({ ...f, [key]: e.target.value }))}
                  className="mt-1 w-full rounded border border-gray-300 px-3 py-2 text-sm"
                />
              </div>
            ))}

            <div className="flex flex-wrap items-center gap-3 border-t border-gray-200 pt-4">
              <button
                type="button"
                onClick={handleSave}
                className="rounded bg-gray-100 px-4 py-2 text-sm font-medium text-gray-800 hover:bg-gray-200"
              >
                Save draft
              </button>
              <button
                type="button"
                onClick={handlePreview}
                className="rounded border border-gray-300 px-4 py-2 text-sm font-medium text-gray-800 hover:bg-gray-50"
              >
                Preview
              </button>
              <label className="flex items-center gap-2 text-sm text-gray-700">
                <span className="sr-only">Send at</span>
                <input
                  type="datetime-local"
                  value={scheduleAt}
                  onChange={(e) => setScheduleAt(e.target.value)}
                  className="rounded border border-gray-300 px-2 py-1.5 text-sm"
                  aria-label="Send at"
                />
              </label>
              <button
                type="button"
                onClick={handleSchedule}
                className="rounded bg-green-600 px-4 py-2 text-sm font-medium text-white hover:bg-green-700"
              >
                {editing?.status === 'scheduled' ? 'Reschedule' : 'Schedule'}
              </button>
              {editing?.status === 'scheduled' ? (
                <button
                  type="button"
                  onClick={handleUnschedule}
                  className="text-sm font-medium text-yellow-700 hover:text-yellow-900"
                >
                  Unschedule
                </button>
              ) : null}
              {editing ? (
                <button
                  type="button"
                  onClick={handleDelete}
                  className="ml-auto text-sm font-medium text-red-600 hover:text-red-800"
                >
                  Delete
                </button>
              ) : null}
            </div>
          </fieldset>

          {previewHtml ? (
            <div className="mt-6 rounded-lg border border-gray-200 bg-white p-4 shadow-sm">
              <h3 className="mb-1 text-sm font-semibold text-gray-900">Email preview</h3>
              <p className="mb-3 text-xs text-gray-500">
                The &ldquo;Your trees&rdquo; section uses a sample sponsor. Each subscriber sees
                their own trees.
              </p>
              <iframe
                title="Newsletter email preview"
                sandbox=""
                srcDoc={previewHtml}
                className="h-[640px] w-full rounded border border-gray-200"
              />
            </div>
          ) : null}
        </section>
      </div>
    </div>
  );
}
