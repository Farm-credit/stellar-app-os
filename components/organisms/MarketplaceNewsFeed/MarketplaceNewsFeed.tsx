'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  ArrowDownRight,
  ArrowUpRight,
  ExternalLink,
  Leaf,
  Newspaper,
  RefreshCw,
  Search,
  ShoppingCart,
  Tag,
} from 'lucide-react';
import { Badge } from '@/components/atoms/Badge';
import { Text } from '@/components/atoms/Text';
import { cn } from '@/lib/utils';

export type MarketplaceActivityEventType = 'purchase' | 'listing' | 'retirement';

export interface MarketplaceActivityEvent {
  id: string;
  type: MarketplaceActivityEventType;
  projectId: string;
  projectName?: string;
  txHash: string;
  amount?: string;
  price?: string;
  ledger?: number;
  timestamp: string;
  actor?: string;
}

type EventTypeFilter = MarketplaceActivityEventType | 'all';

const EVENT_TYPE_OPTIONS: Array<{ value: EventTypeFilter; label: string }> = [
  { value: 'all', label: 'All activity' },
  { value: 'purchase', label: 'Purchase' },
  { value: 'listing', label: 'Listing' },
  { value: 'retirement', label: 'Retirement' },
];

const EVENT_TYPE_META: Record<
  MarketplaceActivityEventType,
  { label: string; icon: typeof ShoppingCart; badgeClass: string }
> = {
  purchase: {
    label: 'Purchase',
    icon: ShoppingCart,
    badgeClass: 'border-emerald-500/40 text-emerald-600',
  },
  listing: {
    label: 'Listing',
    icon: Tag,
    badgeClass: 'border-stellar-blue/40 text-stellar-blue',
  },
  retirement: {
    label: 'Retirement',
    icon: Leaf,
    badgeClass: 'border-amber-500/40 text-amber-600',
  },
};

const POLL_INTERVAL_MS = 15_000;

function relativeTime(date: string): string {
  const diffMs = Date.now() - new Date(date).getTime();
  if (!Number.isFinite(diffMs) || diffMs < 0) return 'Just now';
  const minutes = Math.floor(diffMs / 60_000);
  if (minutes < 1) return 'Just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

function explorerTxUrl(txHash: string): string {
  const network = process.env.NEXT_PUBLIC_STELLAR_NETWORK === 'public' ? 'public' : 'testnet';
  return `https://stellar.expert/explorer/${network}/tx/${encodeURIComponent(txHash)}`;
}

function isActivityEvent(value: unknown): value is MarketplaceActivityEvent {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.id === 'string' &&
    typeof candidate.projectId === 'string' &&
    typeof candidate.txHash === 'string' &&
    typeof candidate.timestamp === 'string' &&
    (candidate.type === 'purchase' ||
      candidate.type === 'listing' ||
      candidate.type === 'retirement')
  );
}

function normalizeEvents(payload: unknown): MarketplaceActivityEvent[] {
  const raw = Array.isArray(payload)
    ? payload
    : payload && typeof payload === 'object' && Array.isArray((payload as { events?: unknown }).events)
      ? ((payload as { events: unknown[] }).events)
      : [];
  return raw.filter(isActivityEvent);
}

function mergeEvents(
  existing: MarketplaceActivityEvent[],
  incoming: MarketplaceActivityEvent[]
): MarketplaceActivityEvent[] {
  const byId = new Map<string, MarketplaceActivityEvent>();
  for (const event of existing) byId.set(event.id, event);
  for (const event of incoming) byId.set(event.id, event);
  return Array.from(byId.values()).sort(
    (a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()
  );
}

function ActivityRow({ event }: { event: MarketplaceActivityEvent }) {
  const { icon: Icon, label, badgeClass } = EVENT_TYPE_META[event.type];
  return (
    <tr className="border-b border-border last:border-b-0">
      <td className="px-4 py-3">
        <Badge variant="outline" className={cn('gap-1.5', badgeClass)}>
          <Icon className="h-3.5 w-3.5" aria-hidden="true" />
          {label}
        </Badge>
      </td>
      <td className="px-4 py-3">
        <Link
          href={`/projects/${encodeURIComponent(event.projectId)}`}
          className="font-medium text-foreground underline-offset-4 hover:text-stellar-blue hover:underline"
        >
          {event.projectName ?? event.projectId}
        </Link>
      </td>
      <td className="px-4 py-3 text-sm text-muted-foreground">
        {event.amount ? `${event.amount} credits` : '—'}
        {event.price ? <span className="ml-2 text-xs">@ {event.price}</span> : null}
      </td>
      <td className="px-4 py-3 text-sm text-muted-foreground">
        <a
          href={explorerTxUrl(event.txHash)}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 font-mono text-xs text-stellar-blue hover:underline"
        >
          {event.txHash.slice(0, 8)}…{event.txHash.slice(-6)}
          <ExternalLink className="h-3 w-3" aria-hidden="true" />
        </a>
      </td>
      <td className="whitespace-nowrap px-4 py-3 text-right text-xs text-muted-foreground">
        {relativeTime(event.timestamp)}
      </td>
    </tr>
  );
}

export interface MarketplaceNewsFeedProps {
  /** Optional initial events (useful for SSR/tests). */
  initialEvents?: MarketplaceActivityEvent[];
  /** Override the polling interval in milliseconds. */
  pollIntervalMs?: number;
  /** Override the events endpoint (defaults to the indexer event worker API). */
  endpoint?: string;
}

export function MarketplaceNewsFeed({
  initialEvents = [],
  pollIntervalMs = POLL_INTERVAL_MS,
  endpoint = '/api/indexer/events',
}: MarketplaceNewsFeedProps = {}) {
  const [events, setEvents] = useState<MarketplaceActivityEvent[]>(() =>
    mergeEvents([], initialEvents)
  );
  const [filter, setFilter] = useState<EventTypeFilter>('all');
  const [query, setQuery] = useState('');
  const [isLoading, setIsLoading] = useState(initialEvents.length === 0);
  const [error, setError] = useState<string | null>(null);
  const mountedRef = useRef(true);

  const fetchEvents = useCallback(async () => {
    try {
      const response = await fetch(endpoint, {
        headers: { Accept: 'application/json' },
        cache: 'no-store',
      });
      if (!response.ok) {
        throw new Error(`Failed to load activity (${response.status})`);
      }
      const payload: unknown = await response.json();
      if (!mountedRef.current) return;
      setEvents((prev) => mergeEvents(prev, normalizeEvents(payload)));
      setError(null);
    } catch (err) {
      if (!mountedRef.current) return;
      setError(err instanceof Error ? err.message : 'Failed to load marketplace activity');
    } finally {
      if (mountedRef.current) setIsLoading(false);
    }
  }, [endpoint]);

  useEffect(() => {
    mountedRef.current = true;
    void fetchEvents();

    let source: EventSource | null = null;
    if (typeof window !== 'undefined' && 'EventSource' in window) {
      try {
        source = new EventSource(`${endpoint}?stream=1`);
        source.onmessage = (message) => {
          try {
            const parsed: unknown = JSON.parse(message.data);
            const incoming = normalizeEvents(parsed);
            if (incoming.length > 0) {
              setEvents((prev) => mergeEvents(prev, incoming));
              setError(null);
            }
          } catch {
            // Ignore malformed stream frames; polling remains the fallback.
          }
        };
        source.onerror = () => {
          source?.close();
          source = null;
        };
      } catch {
        source = null;
      }
    }

    const interval = window.setInterval(() => {
      void fetchEvents();
    }, pollIntervalMs);

    return () => {
      mountedRef.current = false;
      window.clearInterval(interval);
      source?.close();
    };
  }, [endpoint, fetchEvents, pollIntervalMs]);

  const filteredEvents = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase();
    return events.filter((event) => {
      const matchesType = filter === 'all' || event.type === filter;
      const searchable = `${event.projectId} ${event.projectName ?? ''} ${event.txHash} ${
        event.actor ?? ''
      }`.toLowerCase();
      return matchesType && (!normalizedQuery || searchable.includes(normalizedQuery));
    });
  }, [events, filter, query]);

  return (
    <section
      aria-labelledby="market-activity-heading"
      className="mb-10 rounded-3xl border border-border bg-card p-6 shadow-sm md:p-8"
    >
      <div className="flex flex-col justify-between gap-5 lg:flex-row lg:items-end">
        <div className="max-w-2xl">
          <div className="mb-3 flex items-center gap-2 text-stellar-blue">
            <Newspaper className="h-5 w-5" aria-hidden="true" />
            <Text variant="label" as="span" className="text-stellar-blue">
              Live marketplace activity
            </Text>
          </div>
          <Text variant="h3" as="h2" id="market-activity-heading">
            Recent purchases, listings &amp; retirements
          </Text>
          <Text variant="muted" as="p" className="mt-2">
            Streamed from the Soroban event indexer as carbon credits are listed, traded, and
            retired on-chain.
          </Text>
        </div>
        <div className="flex w-full max-w-xs items-center gap-2">
          <label className="relative block flex-1">
            <span className="sr-only">Search marketplace activity</span>
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search project or tx"
              className="h-10 w-full rounded-xl border border-border bg-background pl-9 pr-3 text-sm outline-none transition focus:border-stellar-blue focus:ring-2 focus:ring-stellar-blue/20"
            />
          </label>
          <button
            type="button"
            onClick={() => void fetchEvents()}
            aria-label="Refresh activity"
            className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-border bg-background text-muted-foreground transition hover:border-stellar-blue hover:text-foreground"
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </div>

      <div
        className="mt-7 flex gap-2 overflow-x-auto pb-1"
        role="tablist"
        aria-label="Marketplace activity types"
      >
        {EVENT_TYPE_OPTIONS.map((option) => (
          <button
            key={option.value}
            type="button"
            role="tab"
            aria-selected={filter === option.value}
            onClick={() => setFilter(option.value)}
            className={cn(
              'whitespace-nowrap rounded-full border px-4 py-2 text-sm font-medium transition-colors',
              filter === option.value
                ? 'border-stellar-blue bg-stellar-blue text-white'
                : 'border-border bg-background text-muted-foreground hover:border-stellar-blue hover:text-foreground'
            )}
          >
            {option.label}
          </button>
        ))}
      </div>

      {error ? (
        <div
          role="alert"
          className="mt-5 flex items-center justify-between gap-3 rounded-2xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm text-amber-700"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void fetchEvents()}
            className="inline-flex items-center gap-1 font-medium underline-offset-4 hover:underline"
          >
            <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
            Retry
          </button>
        </div>
      ) : null}

      <div className="mt-5 overflow-x-auto rounded-2xl border border-border" aria-live="polite">
        {isLoading && events.length === 0 ? (
          <p className="p-8 text-center text-sm text-muted-foreground">
            Loading marketplace activity…
          </p>
        ) : filteredEvents.length > 0 ? (
          <table className="w-full min-w-[640px] border-collapse text-left">
            <thead>
              <tr className="border-b border-border bg-background text-xs uppercase tracking-wide text-muted-foreground">
                <th scope="col" className="px-4 py-3 font-medium">
                  Event
                </th>
                <th scope="col" className="px-4 py-3 font-medium">
                  Project
                </th>
                <th scope="col" className="px-4 py-3 font-medium">
                  Amount
                </th>
                <th scope="col" className="px-4 py-3 font-medium">
                  Transaction
                </th>
                <th scope="col" className="px-4 py-3 text-right font-medium">
                  When
                </th>
              </tr>
            </thead>
            <tbody>
              {filteredEvents.map((event) => (
                <ActivityRow event={event} key={event.id} />
              ))}
            </tbody>
          </table>
        ) : (
          <p className="p-8 text-center text-sm text-muted-foreground">
            {events.length === 0
              ? 'No marketplace activity has been indexed yet.'
              : 'No activity matches your filters.'}
          </p>
        )}
      </div>

      {events.length > 0 ? (
        <div className="mt-3 flex items-center justify-end gap-2 text-xs text-muted-foreground">
          <ArrowDownRight className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Auto-updating as new Soroban events arrive</span>
        </div>
      ) : null}
    </section>
  );
}
