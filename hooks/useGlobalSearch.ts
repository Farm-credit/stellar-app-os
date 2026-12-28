'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useDebounce } from '@/hooks/useDebounce';
import {
  GLOBAL_SEARCH_CACHE_TTL_MS,
  GLOBAL_SEARCH_DEBOUNCE_MS,
  pushSearchHistory,
  readSearchHistory,
  type GlobalSearchResponse,
  type GlobalSearchResult,
} from '@/lib/global-search';

interface CacheEntry {
  at: number;
  results: GlobalSearchResult[];
}

export interface UseGlobalSearch {
  open: boolean;
  setOpen: (open: boolean) => void;
  query: string;
  setQuery: (query: string) => void;
  results: GlobalSearchResult[];
  loading: boolean;
  /** True once a settled search for a non-empty query returned nothing. */
  empty: boolean;
  history: string[];
  /** Records the current query in history (call when a result is chosen). */
  commit: (query?: string) => void;
}

/**
 * Global search state: 300ms debounced query, 60s result cache, last-5
 * history in localStorage and the Cmd/Ctrl+K shortcut that toggles the dialog.
 */
export function useGlobalSearch(): UseGlobalSearch {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<GlobalSearchResult[]>([]);
  const [loading, setLoading] = useState(false);
  const [settledFor, setSettledFor] = useState('');
  const [history, setHistory] = useState<string[]>([]);
  const cache = useRef(new Map<string, CacheEntry>());
  const debounced = useDebounce(query.trim(), GLOBAL_SEARCH_DEBOUNCE_MS);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpen((o) => !o);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    if (open) setHistory(readSearchHistory());
  }, [open]);

  useEffect(() => {
    if (!debounced) {
      setResults([]);
      setLoading(false);
      setSettledFor('');
      return;
    }
    const key = debounced.toLowerCase();
    const hit = cache.current.get(key);
    if (hit && Date.now() - hit.at < GLOBAL_SEARCH_CACHE_TTL_MS) {
      setResults(hit.results);
      setSettledFor(debounced);
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    setLoading(true);
    fetch(`/api/search/global?q=${encodeURIComponent(debounced)}`, { signal: controller.signal })
      .then((res) => (res.ok ? (res.json() as Promise<GlobalSearchResponse>) : null))
      .then((body) => {
        const found = body?.results ?? [];
        cache.current.set(key, { at: Date.now(), results: found });
        setResults(found);
        setSettledFor(debounced);
        setLoading(false);
      })
      .catch((err: unknown) => {
        if ((err as { name?: string }).name === 'AbortError') return;
        setResults([]);
        setSettledFor(debounced);
        setLoading(false);
      });
    return () => controller.abort();
  }, [debounced]);

  const commit = useCallback(
    (value?: string) => setHistory(pushSearchHistory(value ?? query)),
    [query]
  );

  return {
    open,
    setOpen,
    query,
    setQuery,
    results,
    loading,
    empty: !loading && debounced !== '' && settledFor === debounced && results.length === 0,
    history,
    commit,
  };
}
