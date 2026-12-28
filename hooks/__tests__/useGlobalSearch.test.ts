import { renderHook, act, waitFor } from '@testing-library/react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { useGlobalSearch } from '@/hooks/useGlobalSearch';
import {
  GLOBAL_SEARCH_HISTORY_KEY,
  groupByCategory,
  isTransactionHash,
  pushSearchHistory,
  readSearchHistory,
  searchFarmers,
  searchProjects,
} from '@/lib/global-search';

const sample = {
  query: 'forest',
  results: [
    { id: 'p1', category: 'projects', title: 'Forest', subtitle: 's', url: '/projects/p1' },
  ],
};

describe('global search library', () => {
  beforeEach(() => localStorage.clear());

  it('matches projects by name or description', () => {
    expect(searchProjects('amazon').length).toBeGreaterThan(0);
    expect(searchProjects('zzzzzz')).toEqual([]);
    expect(searchProjects('  ')).toEqual([]);
  });

  it('matches farmers by id and location', () => {
    expect(searchFarmers('planter-001')[0]?.id).toBe('planter-001');
    expect(searchFarmers('kano').length).toBeGreaterThan(0);
  });

  it('detects transaction hashes', () => {
    expect(isTransactionHash('a'.repeat(64))).toBe(true);
    expect(isTransactionHash('abc')).toBe(false);
  });

  it('groups results by category in a fixed order', () => {
    const grouped = groupByCategory([
      { id: '1', category: 'farmers', title: '', subtitle: '', url: '' },
      { id: '2', category: 'projects', title: '', subtitle: '', url: '' },
    ]);
    expect(grouped.map(([c]) => c)).toEqual(['projects', 'farmers']);
  });

  it('keeps only the last 5 unique searches, newest first', () => {
    ['a', 'b', 'c', 'd', 'e', 'f', 'C'].forEach((q) => pushSearchHistory(q));
    expect(readSearchHistory()).toEqual(['C', 'f', 'e', 'd', 'b']);
    expect(JSON.parse(localStorage.getItem(GLOBAL_SEARCH_HISTORY_KEY) ?? '[]')).toHaveLength(5);
  });

  it('survives corrupt storage', () => {
    localStorage.setItem(GLOBAL_SEARCH_HISTORY_KEY, '{not json');
    expect(readSearchHistory()).toEqual([]);
  });
});

describe('useGlobalSearch', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    localStorage.clear();
    fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => sample });
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('toggles open with Ctrl+K and Cmd+K', () => {
    const { result } = renderHook(() => useGlobalSearch());
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true }));
    });
    expect(result.current.open).toBe(true);
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', metaKey: true }));
    });
    expect(result.current.open).toBe(false);
  });

  it('debounces by 300ms before fetching', async () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useGlobalSearch());
    act(() => result.current.setQuery('forest'));
    await act(async () => {
      vi.advanceTimersByTime(299);
    });
    expect(fetchMock).not.toHaveBeenCalled();
    await act(async () => {
      vi.advanceTimersByTime(2);
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('serves repeat queries from the 60s cache', async () => {
    const { result } = renderHook(() => useGlobalSearch());
    act(() => result.current.setQuery('forest'));
    await waitFor(() => expect(result.current.results).toHaveLength(1));
    act(() => result.current.setQuery(''));
    await waitFor(() => expect(result.current.results).toHaveLength(0));
    act(() => result.current.setQuery('Forest'));
    await waitFor(() => expect(result.current.results).toHaveLength(1));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('flags an empty state when nothing matches', async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ query: 'x', results: [] }) });
    const { result } = renderHook(() => useGlobalSearch());
    act(() => result.current.setQuery('nothing'));
    await waitFor(() => expect(result.current.empty).toBe(true));
  });

  it('records history on commit', () => {
    const { result } = renderHook(() => useGlobalSearch());
    act(() => result.current.commit('mangrove'));
    expect(result.current.history).toEqual(['mangrove']);
  });
});
