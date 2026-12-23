'use client';

import React from 'react';
import Link from 'next/link';
import { Briefcase, History, Loader2, Receipt, Search, Sprout } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { useGlobalSearch } from '@/hooks/useGlobalSearch';
import {
  CATEGORY_LABELS,
  GLOBAL_SEARCH_SUGGESTIONS,
  groupByCategory,
  type GlobalSearchCategory,
} from '@/lib/global-search';

const CATEGORY_ICONS: Record<GlobalSearchCategory, React.ComponentType<{ className?: string }>> = {
  projects: Briefcase,
  farmers: Sprout,
  transactions: Receipt,
};

/** Command-palette style search, opened anywhere with Cmd/Ctrl+K. */
export function GlobalSearch(): React.ReactElement {
  const { open, setOpen, query, setQuery, results, loading, empty, history, commit } =
    useGlobalSearch();
  const grouped = groupByCategory(results);

  const close = (): void => {
    commit();
    setOpen(false);
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="top-[20%] translate-y-0 gap-0 p-0 sm:max-w-xl">
        <DialogTitle className="sr-only">Search</DialogTitle>
        <DialogDescription className="sr-only">
          Search projects, farmers and transactions
        </DialogDescription>
        <div className="flex items-center gap-2 border-b px-4 py-3">
          <Search className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search projects, farmers, transaction hashes…"
            aria-label="Global search"
            className="flex-1 bg-transparent text-sm outline-none"
          />
          {loading && <Loader2 className="h-4 w-4 animate-spin" aria-label="Searching" />}
        </div>

        <div className="max-h-80 overflow-y-auto p-2" aria-live="polite">
          {grouped.map(([category, items]) => {
            const Icon = CATEGORY_ICONS[category];
            return (
              <section key={category} aria-label={CATEGORY_LABELS[category]} className="mb-2">
                <h3 className="px-2 py-1 text-xs font-semibold uppercase text-muted-foreground">
                  {CATEGORY_LABELS[category]}
                </h3>
                <ul>
                  {items.map((r) => (
                    <li key={`${r.category}-${r.id}`}>
                      <Link
                        href={r.url}
                        onClick={close}
                        className="flex items-center gap-3 rounded-md px-2 py-2 text-sm hover:bg-muted focus-visible:bg-muted"
                      >
                        <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                        <span className="min-w-0">
                          <span className="block truncate font-medium">{r.title}</span>
                          <span className="block truncate text-xs text-muted-foreground">
                            {r.subtitle}
                          </span>
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}

          {empty && (
            <div className="px-2 py-6 text-center text-sm">
              <p className="mb-3 text-muted-foreground">No results for “{query.trim()}”. Try:</p>
              <div className="flex flex-wrap justify-center gap-2">
                {GLOBAL_SEARCH_SUGGESTIONS.map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => setQuery(s)}
                    className="rounded-full border px-3 py-1 hover:bg-muted"
                  >
                    {s}
                  </button>
                ))}
              </div>
            </div>
          )}

          {!query.trim() && history.length > 0 && (
            <section aria-label="Recent searches">
              <h3 className="px-2 py-1 text-xs font-semibold uppercase text-muted-foreground">
                Recent
              </h3>
              <ul>
                {history.map((h) => (
                  <li key={h}>
                    <button
                      type="button"
                      onClick={() => setQuery(h)}
                      className="flex w-full items-center gap-3 rounded-md px-2 py-2 text-left text-sm hover:bg-muted"
                    >
                      <History className="h-4 w-4" aria-hidden="true" />
                      {h}
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {!query.trim() && history.length === 0 && (
            <p className="px-2 py-6 text-center text-sm text-muted-foreground">
              Start typing to search. Press Esc to close.
            </p>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
