/**
 * Live tree + NFT certificate lookup for GET /api/certificates/[tree_id].
 * Replaces static mock with verified PostgreSQL trees/planters rows enriched
 * with Horizon NFT metadata. Only verified, non-deleted trees are eligible;
 * anything else returns null so the route answers a clean 404. Closes #1999
 */
import { getPool } from '@/lib/db/client';
import { TREE_SPECIES } from '@/lib/constants/species';
import type { Tree, TreeSpecies } from '@/lib/types/tree';

export interface NftCertificateMetadata {
  contractAddress: string;
  tokenId: string;
  fundingTxHash: string | null;
  escrowAccount: string | null;
  horizon: {
    accountId: string;
    sequence: string | null;
    balances: Array<{ assetType: string; assetCode: string | null; balance: string }>;
  } | null;
}

export interface LiveTreeCertificate {
  tree: Tree;
  planterName: string | null;
  planterRegion: string | null;
  verifiedAt: string | null;
  nft: NftCertificateMetadata;
}

export interface LiveTreeRow {
  id: number;
  tree_ref: string;
  contract_address: string;
  token_id: number;
  species_slug: string | null;
  lat: string;
  lng: string;
  region: string;
  country_code: string;
  status: Tree['status'];
  escrow_account: string | null;
  funding_tx_hash: string | null;
  planted_at: Date | string | null;
  verified_at: Date | string | null;
  planter_name: string | null;
  planter_region: string | null;
}

const VERIFIED_STATUSES = new Set(['verified', 'completed']);

export function isCertificateEligible(row: Pick<LiveTreeRow, 'status' | 'verified_at'>): boolean {
  return VERIFIED_STATUSES.has(row.status) && row.verified_at !== null;
}

function speciesFromSlug(slug: string | null): { name: TreeSpecies; co2KgPerYear: number } {
  const match = TREE_SPECIES.find((s) => s.slug === slug);
  if (match) return { name: match.name, co2KgPerYear: match.co2KgPerYear };
  const fallback = (slug ?? 'unknown')
    .split('-')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
  return { name: fallback as TreeSpecies, co2KgPerYear: 0 };
}

function toIso(value: Date | string | null): string | undefined {
  if (!value) return undefined;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

export function mapLiveTreeRow(row: LiveTreeRow): LiveTreeCertificate {
  const species = speciesFromSlug(row.species_slug);
  const tree: Tree = {
    id: String(row.id),
    treeId: row.tree_ref,
    species: species.name,
    region: row.country_code ? `${row.region}, ${row.country_code}` : row.region,
    status: row.status,
    plantedAt: toIso(row.planted_at),
    lat: Number(row.lat),
    lng: Number(row.lng),
    co2OffsetKgPerYear: species.co2KgPerYear,
    projectName: `${row.region} Reforestation`,
    nftTokenId: String(row.token_id),
    sponsorName: row.planter_name ?? undefined,
  };
  return {
    tree,
    planterName: row.planter_name,
    planterRegion: row.planter_region,
    verifiedAt: toIso(row.verified_at) ?? null,
    nft: {
      contractAddress: row.contract_address,
      tokenId: String(row.token_id),
      fundingTxHash: row.funding_tx_hash,
      escrowAccount: row.escrow_account,
      horizon: null,
    },
  };
}

function horizonBaseUrl(): string {
  if (process.env.NEXT_PUBLIC_HORIZON_URL) return process.env.NEXT_PUBLIC_HORIZON_URL;
  return process.env.NEXT_PUBLIC_STELLAR_NETWORK === 'mainnet'
    ? 'https://horizon.stellar.org'
    : 'https://horizon-testnet.stellar.org';
}

/** Best-effort Horizon enrichment; failures resolve to null, never throw. */
export async function fetchHorizonNftMetadata(
  accountId: string | null,
  fetchFn: typeof fetch = fetch
): Promise<NftCertificateMetadata['horizon']> {
  if (!accountId || !accountId.startsWith('G')) return null;
  try {
    const res = await fetchFn(`${horizonBaseUrl()}/accounts/${accountId}`, {
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return null;
    const account = (await res.json()) as {
      id?: string;
      sequence?: string;
      balances?: Array<{ asset_type: string; asset_code?: string; balance: string }>;
    };
    return {
      accountId: account.id ?? accountId,
      sequence: account.sequence ?? null,
      balances: (account.balances ?? []).map((b) => ({
        assetType: b.asset_type,
        assetCode: b.asset_code ?? null,
        balance: b.balance,
      })),
    };
  } catch {
    return null;
  }
}

export async function getLiveTreeCertificate(
  treeId: string
): Promise<LiveTreeCertificate | null> {
  const { rows } = await getPool().query<LiveTreeRow>(
    `SELECT t.id, t.tree_ref, t.contract_address, t.token_id, t.species_slug,
            t.lat, t.lng, t.region, t.country_code, t.status,
            t.escrow_account, t.funding_tx_hash, t.planted_at, t.verified_at,
            p.full_name AS planter_name, p.region AS planter_region
       FROM trees t
       LEFT JOIN planters p ON p.id = t.planter_id AND p.deleted_at IS NULL
      WHERE (t.tree_ref = $1 OR t.id::text = $1)
        AND t.deleted_at IS NULL
        AND t.status IN ('verified', 'completed')
        AND t.verified_at IS NOT NULL
      LIMIT 1`,
    [treeId]
  );
  const row = rows[0];
  if (!row || !isCertificateEligible(row)) return null;
  const certificate = mapLiveTreeRow(row);
  certificate.nft.horizon = await fetchHorizonNftMetadata(row.escrow_account);
  return certificate;
}
