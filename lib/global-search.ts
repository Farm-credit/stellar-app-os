import { mockCarbonProjects } from '@/lib/api/mock/carbonProjects';
import { mockPlanterProfiles } from '@/lib/api/mock/planterProfiles';

interface FarmerRecord {
  id: string;
  fullName: string;
  location: string;
}

// The planter mock data carries more fields than the shared type declares.
const FARMERS = mockPlanterProfiles as unknown as FarmerRecord[];

export type GlobalSearchCategory = 'projects' | 'farmers' | 'transactions';

export interface GlobalSearchResult {
  id: string;
  category: GlobalSearchCategory;
  title: string;
  subtitle: string;
  url: string;
}

export interface GlobalSearchResponse {
  query: string;
  results: GlobalSearchResult[];
}

export const GLOBAL_SEARCH_DEBOUNCE_MS = 300;
export const GLOBAL_SEARCH_CACHE_TTL_MS = 60_000;
export const GLOBAL_SEARCH_HISTORY_KEY = 'global-search-history';
export const GLOBAL_SEARCH_HISTORY_LIMIT = 5;
export const GLOBAL_SEARCH_SUGGESTIONS = [
  'reforestation',
  'Kano',
  'mangrove',
  'Gold Standard',
] as const;

export const CATEGORY_LABELS: Record<GlobalSearchCategory, string> = {
  projects: 'Projects',
  farmers: 'Farmers',
  transactions: 'Transactions',
};

const TX_HASH_RE = /^[0-9a-f]{64}$/i;

export function isTransactionHash(query: string): boolean {
  return TX_HASH_RE.test(query.trim());
}

/** Projects: matched on name or description. */
export function searchProjects(query: string): GlobalSearchResult[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  return mockCarbonProjects
    .filter((p) => p.name.toLowerCase().includes(q) || p.description.toLowerCase().includes(q))
    .map((p) => ({
      id: p.id,
      category: 'projects' as const,
      title: p.name,
      subtitle: `${p.location} · $${p.pricePerTon}/t`,
      url: `/projects/${p.id}`,
    }));
}

/** Farmers: matched on ID or location. */
export function searchFarmers(query: string): GlobalSearchResult[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  return FARMERS.filter(
    (f) => f.id.toLowerCase().includes(q) || f.location.toLowerCase().includes(q)
  ).map((f) => ({
    id: f.id,
    category: 'farmers' as const,
    title: f.fullName,
    subtitle: `${f.id} · ${f.location}`,
    url: `/planters/${f.id}`,
  }));
}

/** Result for a transaction hash that was confirmed on the network. */
export function transactionResult(hash: string): GlobalSearchResult {
  const h = hash.trim().toLowerCase();
  return {
    id: h,
    category: 'transactions',
    title: `${h.slice(0, 8)}…${h.slice(-8)}`,
    subtitle: 'Stellar transaction',
    url: `https://stellar.expert/explorer/testnet/tx/${h}`,
  };
}

export function searchLocal(query: string): GlobalSearchResult[] {
  return [...searchProjects(query), ...searchFarmers(query)];
}

export function groupByCategory(
  results: GlobalSearchResult[]
): Array<[GlobalSearchCategory, GlobalSearchResult[]]> {
  const order: GlobalSearchCategory[] = ['projects', 'farmers', 'transactions'];
  return order
    .map((c): [GlobalSearchCategory, GlobalSearchResult[]] => [
      c,
      results.filter((r) => r.category === c),
    ])
    .filter(([, items]) => items.length > 0);
}

// ── search history (localStorage, last 5) ──────────────────────────────────

export function readSearchHistory(): string[] {
  try {
    const raw = window.localStorage.getItem(GLOBAL_SEARCH_HISTORY_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed)
      ? parsed
          .filter((v): v is string => typeof v === 'string')
          .slice(0, GLOBAL_SEARCH_HISTORY_LIMIT)
      : [];
  } catch {
    return [];
  }
}

export function pushSearchHistory(query: string): string[] {
  const q = query.trim();
  if (!q) return readSearchHistory();
  const next = [q, ...readSearchHistory().filter((h) => h.toLowerCase() !== q.toLowerCase())].slice(
    0,
    GLOBAL_SEARCH_HISTORY_LIMIT
  );
  try {
    window.localStorage.setItem(GLOBAL_SEARCH_HISTORY_KEY, JSON.stringify(next));
  } catch {
    // storage unavailable — history is a convenience only
  }
  return next;
}
