/**
 * Local persistence for listings published from the marketplace "List carbon
 * credits" dialog. The marketplace page merges these listings with the API
 * results so a newly published listing is visible immediately.
 */

import type { MarketplaceListing } from '@/lib/types/marketplace';

const STORAGE_KEY = 'farm-credit:marketplace-published-listings';

interface StoredPublishedListing {
  id?: string;
  sellerId?: string;
  sellerName?: string;
  projectId?: string;
  projectName?: string;
  projectType?: MarketplaceListing['projectType'];
  quantity?: number;
  quantityTons?: number;
  pricePerTon?: number;
  pricePerTonUsd?: number;
  vintageYear?: number;
  verificationStatus?: MarketplaceListing['verificationStatus'];
  verificationMethod?: string;
  fundingStatus?: MarketplaceListing['fundingStatus'];
  createdAt?: string;
  listedAt?: string;
  closingAt?: string;
  location?: string;
  creditType?: string;
  listingKind?: MarketplaceListing['listingKind'];
}

const CREDIT_TYPE_TO_PROJECT_TYPE: Record<string, MarketplaceListing['projectType']> = {
  forestry: 'Reforestation',
  renewable_energy: 'Renewable Energy',
  soil_carbon: 'Sustainable Agriculture',
  blue_carbon: 'Mangrove Restoration',
  methane_capture: 'Other',
  energy_efficiency: 'Other',
};

function isBrowser(): boolean {
  return typeof window !== 'undefined' && typeof window.localStorage !== 'undefined';
}

function toListing(raw: StoredPublishedListing): MarketplaceListing | null {
  if (!raw || typeof raw !== 'object') return null;
  const id = typeof raw.id === 'string' && raw.id ? raw.id : null;
  const projectName = typeof raw.projectName === 'string' ? raw.projectName : '';
  const quantity = Number(raw.quantity ?? raw.quantityTons ?? 0);
  const pricePerTon = Number(raw.pricePerTon ?? raw.pricePerTonUsd ?? 0);
  if (!id || !projectName || !Number.isFinite(quantity) || !Number.isFinite(pricePerTon)) {
    return null;
  }

  const listedAt = raw.listedAt ?? raw.createdAt ?? new Date().toISOString();
  const closingAt =
    raw.closingAt ?? new Date(Date.parse(listedAt) + 90 * 24 * 60 * 60 * 1000).toISOString();
  const verificationMethod = raw.verificationMethod;
  const verificationStatus =
    raw.verificationStatus ??
    (verificationMethod === 'Verra' || verificationMethod === 'verra-vcs'
      ? 'Verra (VCS)'
      : verificationMethod === 'Gold Standard' || verificationMethod === 'gold-standard'
        ? 'Gold Standard'
        : verificationMethod === 'Plan Vivo' || verificationMethod === 'plan-vivo'
          ? 'Plan Vivo'
          : 'Pending');

  return {
    id,
    sellerId: raw.sellerId ?? 'local-seller',
    sellerName: raw.sellerName ?? 'You',
    projectName,
    projectType:
      raw.projectType ??
      (raw.creditType ? CREDIT_TYPE_TO_PROJECT_TYPE[raw.creditType] : undefined) ??
      'Other',
    quantity,
    pricePerTon,
    totalPrice: quantity * pricePerTon,
    vintageYear: Number(raw.vintageYear) || new Date().getFullYear(),
    verificationStatus,
    fundingStatus: raw.fundingStatus ?? 'Open',
    listedAt,
    closingAt,
    location: raw.location ?? 'Unknown location',
    isActive: true,
    listingKind: raw.listingKind ?? 'fixed',
  };
}

/** Read listings published from this browser. Safe during SSR. */
export function getPublishedListings(): MarketplaceListing[] {
  if (!isBrowser()) return [];
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    if (!stored) return [];
    const parsed = JSON.parse(stored) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((entry) => toListing(entry as StoredPublishedListing))
      .filter((listing): listing is MarketplaceListing => listing !== null);
  } catch {
    return [];
  }
}

/** Persist a newly published listing for this browser. */
export function savePublishedListing(listing: StoredPublishedListing): MarketplaceListing | null {
  const normalized = toListing(listing);
  if (!normalized || !isBrowser()) return normalized;
  try {
    const existing = getPublishedListings().filter((item) => item.id !== normalized.id);
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify([normalized, ...existing]));
  } catch {
    // Storage can be full or blocked; the listing still renders in memory.
  }
  return normalized;
}
