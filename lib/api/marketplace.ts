import type { MarketplaceListing as Listing } from '../types/marketplace';
import type { NetworkType } from '@/lib/types/wallet';
import {
  getAllMockMarketplaceListings,
  getMockMarketplaceListingById,
} from './mock/marketplaceListings';
import { mockCarbonProjects } from './mock/carbonProjects';

export type MarketplaceListing = Listing;

export type ListingStatus = 'pending' | 'published' | 'archived';

export type CreditType =
  'reforestation' | 'renewable-energy' | 'soil-carbon' | 'blue-carbon' | 'methane-capture';

export type VerificationMethod = 'verra-vcs' | 'gold-standard' | 'plan-vivo' | 'acr' | 'car';

export interface CreateListingPayload {
  sellerId: string;
  sellerName?: string;
  projectId: string;
  projectName: string;
  projectType: string;
  creditType: CreditType;
  quantity: number;
  pricePerTon: number;
  verificationMethod: VerificationMethod;
  vintageYear?: number;
  location?: string;
  closingAt?: string;
  region?: string;
  species?: string;
  methodology?: string;
}

export interface PublishListingPayload {
  stellarListingId: string;
  stellarTxHash: string;
}

export interface MarketplaceListingRecord extends Listing {
  projectId: string;
  creditType: CreditType;
  verificationMethod: VerificationMethod;
  status: ListingStatus;
  stellarListingId?: string;
  stellarTxHash?: string;
  publishedAt?: string;
  /** Canonical region name used for multi-select filtering. */
  region?: string;
  /** Tree species (for forestry / reforestation credits). */
  species?: string;
  /** Carbon methodology identifier (migration 025). */
  methodology?: string;
  /** Hash of the most recent confirmed purchase settlement for this listing. */
  lastPurchaseTxHash?: string;
}

export interface PublishedListingFilters {
  creditType?: CreditType;
  verificationMethod?: VerificationMethod;
  projectType?: string;
  sellerId?: string;
  minPricePerTon?: number;
  maxPricePerTon?: number;
  location?: string;
  /** Multi-select region filter (matches listing region or location). */
  regions?: string[];
  /** Multi-select tree species filter. */
  species?: string[];
  /** Multi-select carbon methodology filter (migration 025). */
  methodologies?: string[];
  /** Inclusive vintage year range. */
  minVintageYear?: number;
  maxVintageYear?: number;
}

export interface MarketplaceFacetBucket {
  value: string;
  count: number;
}

export interface MarketplaceFacets {
  regions: MarketplaceFacetBucket[];
  species: MarketplaceFacetBucket[];
  methodologies: MarketplaceFacetBucket[];
  vintages: MarketplaceFacetBucket[];
  priceRange: { min: number; max: number } | null;
}

export interface MarketplaceFilterResult {
  listings: MarketplaceListingRecord[];
  facets: MarketplaceFacets;
  total: number;
}

export type AuctionStatus = 'open' | 'closed' | 'cancelled';

export interface Bid {
  id: string;
  auctionId: string;
  bidderId: string;
  bidderName?: string;
  amountPerTon: number;
  quantity: number;
  createdAt: string;
}

export interface Auction {
  id: string;
  sellerId: string;
  sellerName: string;
  projectName: string;
  projectType: string;
  quantity: number;
  reservePricePerTon: number;
  minBidIncrement?: number;
  status: AuctionStatus;
  createdAt: string;
  closingAt: string;
  location?: string;
  verificationStatus?: string;
  winnerBidId?: string;
  winningBid?: Bid;
  resolvedAt?: string;
}

export interface AuctionResolution {
  auction: Auction;
  winner: Bid | null;
  losers: Bid[];
  reason?: string;
}

export type HistoricalGranularity = 'day' | 'week' | 'month' | 'quarter' | 'year';

export interface HistoricalDataQuery {
  startDate: string;
  endDate: string;
  granularity?: HistoricalGranularity;
  region?: string;
  projectType?: string;
}

export interface HistoricalDataPoint {
  period: string;
  totalVolume: number;
  totalValue: number;
  averagePricePerTon: number;
  transactionCount: number;
}

export interface HistoricalCarbonData {
  query: HistoricalDataQuery;
  series: HistoricalDataPoint[];
  totals: {
    totalVolume: number;
    totalValue: number;
    averagePricePerTon: number;
    transactionCount: number;
  };
}

export interface ProjectPerformancePoint {
  period: string;
  volume: number;
  value: number;
  averagePricePerTon: number;
}

export interface ProjectPerformanceHistory {
  projectName: string;
  projectType: string;
  region?: string;
  series: ProjectPerformancePoint[];
}

export interface BuyerTrendPoint {
  period: string;
  buyerCount: number;
  newBuyers: number;
  totalVolume: number;
  totalValue: number;
}

export interface BuyerTrends {
  region?: string;
  projectType?: string;
  series: BuyerTrendPoint[];
}

export type CertificationProvider = 'verra' | 'gold-standard';

export interface CertificationProjectData {
  provider: CertificationProvider;
  projectId: string;
  projectName: string;
  projectType: string;
  region?: string;
  status: string;
  verifiedCredits: number;
  renewalDueAt?: string;
  lastSyncedAt: string;
  raw?: unknown;
}

export interface CreditVerificationResult {
  provider: CertificationProvider;
  serialNumber: string;
  verified: boolean;
  projectId?: string;
  vintageYear?: number;
  retired?: boolean;
  message?: string;
  checkedAt: string;
}

interface CreditPurchaseBatch {
  id: string;
  projectName: string;
  projectType: string;
  region?: string;
  buyerId: string;
  quantity: number;
  pricePerTon: number;
  purchasedAt: string;
}

interface TransactionRecord {
  id: string;
  projectName: string;
  projectType: string;
  region?: string;
  buyerId: string;
  quantity: number;
  pricePerTon: number;
  occurredAt: string;
}

const MOCK_AUCTIONS: Record<string, Auction> = {};
const MOCK_BIDS: Record<string, Bid[]> = {};

const MOCK_PURCHASE_BATCHES: CreditPurchaseBatch[] = [
  {
    id: 'batch-1',
    projectName: 'Amazon Rainforest Reforestation',
    projectType: 'Reforestation',
    region: 'South America',
    buyerId: 'GBUYER000000000000000000000000000000000000000000000001',
    quantity: 200,
    pricePerTon: 12.0,
    purchasedAt: '2024-01-20T00:00:00Z',
  },
  {
    id: 'batch-2',
    projectName: 'Sahara Solar Farm Expansion',
    projectType: 'Renewable Energy',
    region: 'Africa',
    buyerId: 'GBUYER000000000000000000000000000000000000000000000002',
    quantity: 80,
    pricePerTon: 15.5,
    purchasedAt: '2024-02-10T00:00:00Z',
  },
  {
    id: 'batch-3',
    projectName: 'Amazon Rainforest Reforestation',
    projectType: 'Reforestation',
    region: 'South America',
    buyerId: 'GBUYER000000000000000000000000000000000000000000000002',
    quantity: 150,
    pricePerTon: 13.25,
    purchasedAt: '2024-03-05T00:00:00Z',
  },
];

const MOCK_TRANSACTIONS: TransactionRecord[] = [
  {
    id: 'tx-1',
    projectName: 'Amazon Rainforest Reforestation',
    projectType: 'Reforestation',
    region: 'South America',
    buyerId: 'GBUYER000000000000000000000000000000000000000000000003',
    quantity: 50,
    pricePerTon: 12.75,
    occurredAt: '2024-01-25T00:00:00Z',
  },
  {
    id: 'tx-2',
    projectName: 'Sahara Solar Farm Expansion',
    projectType: 'Renewable Energy',
    region: 'Africa',
    buyerId: 'GBUYER000000000000000000000000000000000000000000000001',
    quantity: 40,
    pricePerTon: 15.0,
    occurredAt: '2024-02-15T00:00:00Z',
  },
];

let auctionIdCounter = 0;
let bidIdCounter = 0;

function generateAuctionId(): string {
  auctionIdCounter += 1;
  return `auction-${Date.now()}-${auctionIdCounter}`;
}

function generateBidId(): string {
  bidIdCounter += 1;
  return `bid-${Date.now()}-${bidIdCounter}`;
}

export interface PaginatedResult<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
  hasMore: boolean;
}

export interface PaginationParams {
  page?: number;
  pageSize?: number;
}

const DEFAULT_PAGE_SIZE = 20;
const CACHE_TTL_MS = 30_000;

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

const queryCache = new Map<string, CacheEntry<unknown>>();

function readCache<T>(key: string): T | null {
  const entry = queryCache.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    queryCache.delete(key);
    return null;
  }
  return entry.value as T;
}

function writeCache<T>(key: string, value: T): T {
  queryCache.set(key, { value, expiresAt: Date.now() + CACHE_TTL_MS });
  return value;
}

function invalidateCache(prefix: string): void {
  for (const key of queryCache.keys()) {
    if (key.startsWith(prefix)) queryCache.delete(key);
  }
}

function paginate<T>(items: T[], params?: PaginationParams): PaginatedResult<T> {
  const page = Math.max(1, Math.floor(params?.page ?? 1));
  const pageSize = Math.max(1, Math.floor(params?.pageSize ?? DEFAULT_PAGE_SIZE));
  const start = (page - 1) * pageSize;
  const slice = items.slice(start, start + pageSize);
  return {
    items: slice,
    total: items.length,
    page,
    pageSize,
    hasMore: start + slice.length < items.length,
  };
}

export async function createAuction(
  input: Omit<Auction, 'id' | 'status' | 'createdAt' | 'winnerBidId' | 'winningBid' | 'resolvedAt'>
): Promise<Auction> {
  await new Promise((resolve) => setTimeout(resolve, 300));
  if (input.quantity <= 0) throw new Error('Auction quantity must be positive');
  if (input.reservePricePerTon < 0) throw new Error('Reserve price cannot be negative');
  if (new Date(input.closingAt).getTime() <= Date.now()) {
    throw new Error('Auction closing time must be in the future');
  }
  const auction: Auction = {
    ...input,
    id: generateAuctionId(),
    status: 'open',
    createdAt: new Date().toISOString(),
  };
  MOCK_AUCTIONS[auction.id] = auction;
  MOCK_BIDS[auction.id] = [];
  invalidateCache('auctions:');
  return auction;
}

export async function getAuction(id: string): Promise<Auction | null> {
  await new Promise((resolve) => setTimeout(resolve, 200));
  return MOCK_AUCTIONS[id] ?? null;
}

export async function listAuctions(filter?: {
  status?: AuctionStatus;
  projectType?: string;
  sellerId?: string;
}): Promise<Auction[]> {
  await new Promise((resolve) => setTimeout(resolve, 300));
  return Object.values(MOCK_AUCTIONS).filter((auction) => {
    if (filter?.status && auction.status !== filter.status) return false;
    if (filter?.projectType && auction.projectType !== filter.projectType) return false;
    if (filter?.sellerId && auction.sellerId !== filter.sellerId) return false;
    return true;
  });
}

export async function listAuctionsPaginated(
  filter?: {
    status?: AuctionStatus;
    projectType?: string;
    sellerId?: string;
  },
  pagination?: PaginationParams
): Promise<PaginatedResult<Auction>> {
  const auctions = await listAuctions(filter);
  const sorted = [...auctions].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return paginate(sorted, pagination);
}

export async function placeBid(
  auctionId: string,
  input: { bidderId: string; bidderName?: string; amountPerTon: number; quantity: number }
): Promise<Bid> {
  await new Promise((resolve) => setTimeout(resolve, 300));
  const auction = MOCK_AUCTIONS[auctionId];
  if (!auction) throw new Error(`Auction ${auctionId} not found`);
  if (auction.status !== 'open') throw new Error(`Auction ${auctionId} is not open for bidding`);
  if (new Date(auction.closingAt).getTime() <= Date.now()) {
    throw new Error(`Auction ${auctionId} has already closed`);
  }
  if (input.bidderId === auction.sellerId) {
    throw new Error('Sellers cannot bid on their own auctions');
  }
  if (input.amountPerTon <= 0) throw new Error('Bid amount must be positive');
  if (input.quantity <= 0) throw new Error('Bid quantity must be positive');
  if (input.quantity > auction.quantity) {
    throw new Error('Bid quantity exceeds auction quantity');
  }

  const existingBids = MOCK_BIDS[auctionId] ?? [];
  const highest = existingBids.reduce<Bid | null>(
    (best, bid) => (best === null || bid.amountPerTon > best.amountPerTon ? bid : best),
    null
  );
  const minIncrement = auction.minBidIncrement ?? 0;
  if (highest && input.amountPerTon < highest.amountPerTon + minIncrement) {
    throw new Error(
      `Bid must be at least ${(highest.amountPerTon + minIncrement).toFixed(2)} per ton`
    );
  }

  const bid: Bid = {
    id: generateBidId(),
    auctionId,
    bidderId: input.bidderId,
    bidderName: input.bidderName,
    amountPerTon: input.amountPerTon,
    quantity: input.quantity,
    createdAt: new Date().toISOString(),
  };
  existingBids.push(bid);
  MOCK_BIDS[auctionId] = existingBids;
  return bid;
}

export async function getBidsForAuction(auctionId: string): Promise<Bid[]> {
  await new Promise((resolve) => setTimeout(resolve, 200));
  return [...(MOCK_BIDS[auctionId] ?? [])].sort(
    (a, b) => b.amountPerTon - a.amountPerTon || a.createdAt.localeCompare(b.createdAt)
  );
}

export async function getBidsForAuctionPaginated(
  auctionId: string,
  pagination?: PaginationParams
): Promise<PaginatedResult<Bid>> {
  const bids = await getBidsForAuction(auctionId);
  return paginate(bids, pagination);
}

export async function settleAuction(auctionId: string): Promise<AuctionResolution> {
  await new Promise((resolve) => setTimeout(resolve, 300));
  const auction = MOCK_AUCTIONS[auctionId];
  if (!auction) throw new Error(`Auction ${auctionId} not found`);
  if (auction.status === 'cancelled') {
    throw new Error(`Auction ${auctionId} was cancelled`);
  }
  if (auction.status === 'closed') {
    return {
      auction,
      winner: auction.winningBid ?? null,
      losers: [],
      reason: 'Auction already resolved',
    };
  }

  const bids = MOCK_BIDS[auctionId] ?? [];
  const eligible = bids.filter((bid) => bid.amountPerTon >= auction.reservePricePerTon);

  if (eligible.length === 0) {
    auction.status = 'closed';
    auction.resolvedAt = new Date().toISOString();
    return {
      auction,
      winner: null,
      losers: [...bids],
      reason: 'No bids met the reserve price',
    };
  }

  const sorted = [...eligible].sort(
    (a, b) => b.amountPerTon - a.amountPerTon || a.createdAt.localeCompare(b.createdAt)
  );
  const winner = sorted[0];
  const losers = bids.filter((bid) => bid.id !== winner.id);

  auction.status = 'closed';
  auction.winnerBidId = winner.id;
  auction.winningBid = winner;
  auction.resolvedAt = new Date().toISOString();

  return { auction, winner, losers };
}

export const resolveAuction = settleAuction;

function getPeriodKey(date: Date, granularity: HistoricalGranularity): string {
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth();
  switch (granularity) {
    case 'day':
      return date.toISOString().slice(0, 10);
    case 'week': {
      const firstDay = new Date(Date.UTC(year, 0, 1));
      const dayOffset = Math.floor((date.getTime() - firstDay.getTime()) / 86400000);
      const week = Math.floor(dayOffset / 7) + 1;
      return `${year}-W${String(week).padStart(2, '0')}`;
    }
    case 'quarter':
      return `${year}-Q${Math.floor(month / 3) + 1}`;
    case 'year':
      return `${year}`;
    case 'month':
    default:
      return `${year}-${String(month + 1).padStart(2, '0')}`;
  }
}

interface AggregationRecord {
  projectName: string;
  projectType: string;
  region?: string;
  buyerId: string;
  quantity: number;
  pricePerTon: number;
  occurredAt: string;
}

let cachedRecords: AggregationRecord[] | null = null;

function collectRecords(): AggregationRecord[] {
  if (cachedRecords) return cachedRecords;
  const records: AggregationRecord[] = [];
  for (const batch of MOCK_PURCHASE_BATCHES) {
    records.push({
      projectName: batch.projectName,
      projectType: batch.projectType,
      region: batch.region,
      buyerId: batch.buyerId,
      quantity: batch.quantity,
      pricePerTon: batch.pricePerTon,
      occurredAt: batch.purchasedAt,
    });
  }
  for (const tx of MOCK_TRANSACTIONS) {
    records.push({
      projectName: tx.projectName,
      projectType: tx.projectType,
      region: tx.region,
      buyerId: tx.buyerId,
      quantity: tx.quantity,
      pricePerTon: tx.pricePerTon,
      occurredAt: tx.occurredAt,
    });
  }
  for (const listing of Object.values(MOCK_LISTINGS)) {
    if (!listing.isActive) continue;
    records.push({
      projectName: listing.projectName,
      projectType: listing.projectType,
      region: listing.location,
      buyerId: listing.sellerId,
      quantity: listing.quantity,
      pricePerTon: listing.pricePerTon,
      occurredAt: listing.listedAt,
    });
  }
  cachedRecords = records;
  return records;
}

function historicalCacheKey(prefix: string, query: HistoricalDataQuery): string {
  return [
    prefix,
    query.startDate,
    query.endDate,
    query.granularity ?? 'month',
    query.region ?? '',
    query.projectType ?? '',
  ].join('|');
}

function filterRecords(
  records: AggregationRecord[],
  query: HistoricalDataQuery
): AggregationRecord[] {
  const start = new Date(query.startDate).getTime();
  const end = new Date(query.endDate).getTime();
  return records.filter((record) => {
    const time = new Date(record.occurredAt).getTime();
    if (Number.isNaN(time) || time < start || time > end) return false;
    if (query.projectType && record.projectType !== query.projectType) return false;
    if (query.region && record.region !== query.region) return false;
    return true;
  });
}

export async function getHistoricalCarbonData(
  query: HistoricalDataQuery
): Promise<HistoricalCarbonData> {
  const cacheKey = historicalCacheKey('historical', query);
  const cached = readCache<HistoricalCarbonData>(cacheKey);
  if (cached) return cached;
  await new Promise((resolve) => setTimeout(resolve, 400));
  const granularity = query.granularity ?? 'month';
  const records = filterRecords(collectRecords(), query);

  const buckets = new Map<string, { volume: number; value: number; count: number }>();
  for (const record of records) {
    const key = getPeriodKey(new Date(record.occurredAt), granularity);
    const bucket = buckets.get(key) ?? { volume: 0, value: 0, count: 0 };
    bucket.volume += record.quantity;
    bucket.value += record.quantity * record.pricePerTon;
    bucket.count += 1;
    buckets.set(key, bucket);
  }

  const series: HistoricalDataPoint[] = [...buckets.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([period, bucket]) => ({
      period,
      totalVolume: bucket.volume,
      totalValue: bucket.value,
      averagePricePerTon: bucket.volume > 0 ? bucket.value / bucket.volume : 0,
      transactionCount: bucket.count,
    }));

  const totalVolume = series.reduce((sum, point) => sum + point.totalVolume, 0);
  const totalValue = series.reduce((sum, point) => sum + point.totalValue, 0);
  const transactionCount = series.reduce((sum, point) => sum + point.transactionCount, 0);

  return writeCache(cacheKey, {
    query: { ...query, granularity },
    series,
    totals: {
      totalVolume,
      totalValue,
      averagePricePerTon: totalVolume > 0 ? totalValue / totalVolume : 0,
      transactionCount,
    },
  });
}

export async function getProjectPerformanceHistory(
  projectName: string,
  query: HistoricalDataQuery
): Promise<ProjectPerformanceHistory> {
  const cacheKey = `${historicalCacheKey('project', query)}|${projectName}`;
  const cached = readCache<ProjectPerformanceHistory>(cacheKey);
  if (cached) return cached;
  await new Promise((resolve) => setTimeout(resolve, 400));
  const granularity = query.granularity ?? 'month';
  const records = filterRecords(collectRecords(), query).filter(
    (record) => record.projectName === projectName
  );

  const buckets = new Map<string, { volume: number; value: number }>();
  for (const record of records) {
    const key = getPeriodKey(new Date(record.occurredAt), granularity);
    const bucket = buckets.get(key) ?? { volume: 0, value: 0 };
    bucket.volume += record.quantity;
    bucket.value += record.quantity * record.pricePerTon;
    buckets.set(key, bucket);
  }

  const series: ProjectPerformancePoint[] = [...buckets.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([period, bucket]) => ({
      period,
      volume: bucket.volume,
      value: bucket.value,
      averagePricePerTon: bucket.volume > 0 ? bucket.value / bucket.volume : 0,
    }));

  const sample = records[0];
  return writeCache(cacheKey, {
    projectName,
    projectType: sample?.projectType ?? query.projectType ?? 'Unknown',
    region: sample?.region,
    series,
  });
}

export async function getBuyerTrends(query: HistoricalDataQuery): Promise<BuyerTrends> {
  const cacheKey = historicalCacheKey('buyers', query);
  const cached = readCache<BuyerTrends>(cacheKey);
  if (cached) return cached;
  await new Promise((resolve) => setTimeout(resolve, 400));
  const granularity = query.granularity ?? 'month';
  const records = filterRecords(collectRecords(), query);

  const buckets = new Map<string, { buyers: Set<string>; volume: number; value: number }>();
  const seenBuyers = new Set<string>();

  const sorted = [...records].sort((a, b) => a.occurredAt.localeCompare(b.occurredAt));
  for (const record of sorted) {
    const key = getPeriodKey(new Date(record.occurredAt), granularity);
    const bucket = buckets.get(key) ?? { buyers: new Set<string>(), volume: 0, value: 0 };
    bucket.buyers.add(record.buyerId);
    bucket.volume += record.quantity;
    bucket.value += record.quantity * record.pricePerTon;
    buckets.set(key, bucket);
  }

  const series: BuyerTrendPoint[] = [...buckets.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([period, bucket]) => {
      let newBuyers = 0;
      for (const buyer of bucket.buyers) {
        if (!seenBuyers.has(buyer)) {
          seenBuyers.add(buyer);
          newBuyers += 1;
        }
      }
      return {
        period,
        buyerCount: bucket.buyers.size,
        newBuyers,
        totalVolume: bucket.volume,
        totalValue: bucket.value,
      };
    });

  return writeCache(cacheKey, { region: query.region, projectType: query.projectType, series });
}

export async function syncCertificationProject(
  provider: CertificationProvider,
  projectId: string
): Promise<CertificationProjectData> {
  await new Promise((resolve) => setTimeout(resolve, 500));
  const { getCertificationProvider } = await import('./certification');
  const client = getCertificationProvider(provider);
  const project = await client.fetchProject(projectId);
  return {
    provider,
    projectId,
    projectName: project.projectName,
    projectType: project.projectType,
    region: project.region,
    status: project.status,
    verifiedCredits: project.verifiedCredits,
    renewalDueAt: project.renewalDueAt,
    lastSyncedAt: new Date().toISOString(),
    raw: project,
  };
}

export async function verifyCreditCertification(
  provider: CertificationProvider,
  serialNumber: string
): Promise<CreditVerificationResult> {
  await new Promise((resolve) => setTimeout(resolve, 500));
  const { getCertificationProvider } = await import('./certification');
  const client = getCertificationProvider(provider);
  const result = await client.verifyCredit(serialNumber);
  return {
    provider,
    serialNumber,
    verified: result.verified,
    projectId: result.projectId,
    vintageYear: result.vintageYear,
    retired: result.retired,
    message: result.message,
    checkedAt: new Date().toISOString(),
  };
}

const MOCK_LISTINGS: Record<string, Listing> = {
  '1': {
    id: '1',
    sellerId: 'GCXAMPLE1234567890ABCDEF',
    sellerName: 'GreenEarth Fund',
    projectName: 'Amazon Rainforest Reforestation',
    projectType: 'Reforestation',
    quantity: 500,
    pricePerTon: 12.5,
    totalPrice: 6250,
    vintageYear: 2022,
    verificationStatus: 'Verra (VCS)',
    fundingStatus: 'Open',
    listedAt: '2024-01-15T00:00:00Z',
    closingAt: '2024-12-31T00:00:00Z',
    location: 'Amazon Basin, Brazil',
    isActive: true,
    listingKind: 'fixed',
  },
  '2': {
    id: '2',
    sellerId: 'GCXAMPLE9876543210FEDCBA',
    sellerName: 'SolarVerde Corp',
    projectName: 'Sahara Solar Farm Expansion',
    projectType: 'Renewable Energy',
    quantity: 100,
    pricePerTon: 15.0,
    totalPrice: 1500,
    vintageYear: 2023,
    verificationStatus: 'Gold Standard',
    fundingStatus: 'Closing Soon',
    listedAt: '2024-02-01T00:00:00Z',
    closingAt: '2025-03-31T00:00:00Z',
    location: 'Sahara Desert, Morocco',
    isActive: true,
    listingKind: 'fixed',
  },
};

const LEGACY_LISTING_SNAPSHOTS: Record<string, Listing> = Object.fromEntries(
  Object.entries(MOCK_LISTINGS).map(([id, listing]) => [id, { ...listing }])
);

const MOCK_LISTING_RECORDS: Record<string, MarketplaceListingRecord> = {};

interface InventoryOverride {
  quantity: number;
  totalPrice: number;
  isActive: boolean;
  lastPurchaseTxHash?: string;
}

const INVENTORY_OVERRIDES = new Map<string, InventoryOverride>();
const APPLIED_PURCHASE_TX_KEYS = new Set<string>();

let listingIdCounter = 0;

function generateListingId(): string {
  listingIdCounter += 1;
  return `listing-${Date.now()}-${listingIdCounter}`;
}

function toListingRecord(listing: Listing): MarketplaceListingRecord {
  return {
    ...listing,
    projectId: listing.projectId ?? listing.id,
    creditType: listing.creditType ?? 'reforestation',
    verificationMethod: listing.verificationMethod ?? 'verra-vcs',
    status: listing.listingStatus ?? (listing.isActive ? 'published' : 'pending'),
  };
}

function findBaseListing(id: string): Listing | null {
  return MOCK_LISTINGS[id] ?? getMockMarketplaceListingById(id);
}

function applyInventoryOverride(listing: Listing): MarketplaceListingRecord {
  const record = toListingRecord(listing);
  const override = INVENTORY_OVERRIDES.get(listing.id);
  if (!override) return record;
  record.quantity = override.quantity;
  record.totalPrice = override.totalPrice;
  record.isActive = override.isActive;
  record.lastPurchaseTxHash = override.lastPurchaseTxHash ?? record.lastPurchaseTxHash;
  if (record.quantity <= 0) {
    record.status = 'archived';
  }
  return record;
}

function syncLegacyListing(record: MarketplaceListingRecord): void {
  MOCK_LISTINGS[record.id] = {
    ...record,
    isActive: record.status === 'published',
  };
}

export async function createMarketplaceListing(
  payload: CreateListingPayload
): Promise<MarketplaceListingRecord> {
  await new Promise((resolve) => setTimeout(resolve, 300));
  if (!payload.projectId || !payload.projectId.trim()) {
    throw new Error('Project ID is required');
  }
  if (!payload.creditType) {
    throw new Error('Credit type is required');
  }
  if (!payload.verificationMethod) {
    throw new Error('Verification method is required');
  }
  if (!Number.isFinite(payload.quantity) || payload.quantity <= 0) {
    throw new Error('Quantity must be greater than zero');
  }
  if (!Number.isFinite(payload.pricePerTon) || payload.pricePerTon <= 0) {
    throw new Error('Price per ton must be greater than zero');
  }

  const now = new Date().toISOString();
  const record: MarketplaceListingRecord = {
    id: generateListingId(),
    sellerId: payload.sellerId,
    sellerName: payload.sellerName ?? '',
    projectId: payload.projectId,
    projectName: payload.projectName,
    projectType: payload.projectType,
    creditType: payload.creditType,
    quantity: payload.quantity,
    pricePerTon: payload.pricePerTon,
    totalPrice: payload.quantity * payload.pricePerTon,
    vintageYear: payload.vintageYear,
    verificationStatus: payload.verificationMethod,
    verificationMethod: payload.verificationMethod,
    fundingStatus: 'Open',
    listedAt: now,
    closingAt: payload.closingAt,
    location: payload.location,
    region: payload.region,
    species: payload.species,
    methodology: payload.methodology,
    isActive: false,
    status: 'pending',
  };

  MOCK_LISTING_RECORDS[record.id] = record;
  syncLegacyListing(record);
  invalidateCache('listings:');
  return record;
}

export async function publishMarketplaceListing(
  listingId: string,
  payload: PublishListingPayload
): Promise<MarketplaceListingRecord> {
  await new Promise((resolve) => setTimeout(resolve, 300));
  const record = MOCK_LISTING_RECORDS[listingId];
  if (!record) throw new Error(`Listing ${listingId} not found`);
  if (!payload.stellarListingId || !payload.stellarListingId.trim()) {
    throw new Error('Stellar listing ID is required');
  }
  if (!payload.stellarTxHash || !payload.stellarTxHash.trim()) {
    throw new Error('Stellar transaction hash is required');
  }
  if (record.status === 'archived') {
    throw new Error(`Listing ${listingId} is archived and cannot be published`);
  }

  record.status = 'published';
  record.stellarListingId = payload.stellarListingId;
  record.stellarTxHash = payload.stellarTxHash;
  record.publishedAt = new Date().toISOString();
  record.isActive = true;

  syncLegacyListing(record);
  invalidateCache('listings:');
  return record;
}

function normalizeFilterValues(values?: string[]): string[] {
  if (!values) return [];
  const seen = new Set<string>();
  const normalized: string[] = [];
  for (const raw of values) {
    if (typeof raw !== 'string') continue;
    const value = raw.trim();
    if (!value) continue;
    const key = value.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    normalized.push(value);
  }
  return normalized;
}

function matchesAny(candidate: string | undefined, selected: string[]): boolean {
  if (selected.length === 0) return true;
  if (!candidate) return false;
  const normalizedCandidate = candidate.trim().toLowerCase();
  return selected.some((value) => value.toLowerCase() === normalizedCandidate);
}

function resolveListingRegion(record: MarketplaceListingRecord): string | undefined {
  return record.region ?? record.location;
}

function resolveListingSpecies(record: MarketplaceListingRecord): string | undefined {
  return record.species;
}

function resolveListingMethodology(record: MarketplaceListingRecord): string | undefined {
  return record.methodology;
}

function validatePublishedListingFilters(filters?: PublishedListingFilters): void {
  if (!filters) return;
  const { minPricePerTon, maxPricePerTon, minVintageYear, maxVintageYear } = filters;
  if (minPricePerTon !== undefined && (!Number.isFinite(minPricePerTon) || minPricePerTon < 0)) {
    throw new Error('minPricePerTon must be a non-negative number');
  }
  if (maxPricePerTon !== undefined && (!Number.isFinite(maxPricePerTon) || maxPricePerTon < 0)) {
    throw new Error('maxPricePerTon must be a non-negative number');
  }
  if (
    minPricePerTon !== undefined &&
    maxPricePerTon !== undefined &&
    minPricePerTon > maxPricePerTon
  ) {
    throw new Error('minPricePerTon cannot be greater than maxPricePerTon');
  }
  if (
    minVintageYear !== undefined &&
    (!Number.isInteger(minVintageYear) || minVintageYear < 1900 || minVintageYear > 2100)
  ) {
    throw new Error('minVintageYear must be an integer between 1900 and 2100');
  }
  if (
    maxVintageYear !== undefined &&
    (!Number.isInteger(maxVintageYear) || maxVintageYear < 1900 || maxVintageYear > 2100)
  ) {
    throw new Error('maxVintageYear must be an integer between 1900 and 2100');
  }
  if (
    minVintageYear !== undefined &&
    maxVintageYear !== undefined &&
    minVintageYear > maxVintageYear
  ) {
    throw new Error('minVintageYear cannot be greater than maxVintageYear');
  }
}

function matchesPublishedListingFilters(
  record: MarketplaceListingRecord,
  filters: PublishedListingFilters
): boolean {
  if (filters.creditType && record.creditType !== filters.creditType) return false;
  if (filters.verificationMethod && record.verificationMethod !== filters.verificationMethod) {
    return false;
  }
  if (filters.projectType && record.projectType !== filters.projectType) return false;
  if (filters.sellerId && record.sellerId !== filters.sellerId) return false;
  if (filters.location && record.location !== filters.location) return false;

  const regions = normalizeFilterValues(filters.regions);
  if (!matchesAny(resolveListingRegion(record), regions)) return false;

  const species = normalizeFilterValues(filters.species);
  if (!matchesAny(resolveListingSpecies(record), species)) return false;

  const methodologies = normalizeFilterValues(filters.methodologies);
  if (!matchesAny(resolveListingMethodology(record), methodologies)) return false;

  if (filters.minPricePerTon !== undefined && record.pricePerTon < filters.minPricePerTon) {
    return false;
  }
  if (filters.maxPricePerTon !== undefined && record.pricePerTon > filters.maxPricePerTon) {
    return false;
  }
  if (
    filters.minVintageYear !== undefined &&
    (record.vintageYear === undefined || record.vintageYear < filters.minVintageYear)
  ) {
    return false;
  }
  if (
    filters.maxVintageYear !== undefined &&
    (record.vintageYear === undefined || record.vintageYear > filters.maxVintageYear)
  ) {
    return false;
  }
  return true;
}

function buildFacetBuckets(values: Array<string | undefined>): MarketplaceFacetBucket[] {
  const counts = new Map<string, { value: string; count: number }>();
  for (const raw of values) {
    if (!raw) continue;
    const value = raw.trim();
    if (!value) continue;
    const key = value.toLowerCase();
    const existing = counts.get(key);
    if (existing) {
      existing.count += 1;
    } else {
      counts.set(key, { value, count: 1 });
    }
  }
  return [...counts.values()].sort((a, b) => b.count - a.count || a.value.localeCompare(b.value));
}

function buildMarketplaceFacets(records: MarketplaceListingRecord[]): MarketplaceFacets {
  const prices = records.map((record) => record.pricePerTon);
  return {
    regions: buildFacetBuckets(records.map(resolveListingRegion)),
    species: buildFacetBuckets(records.map(resolveListingSpecies)),
    methodologies: buildFacetBuckets(records.map(resolveListingMethodology)),
    vintages: buildFacetBuckets(
      records.map((record) =>
        record.vintageYear !== undefined ? String(record.vintageYear) : undefined
      )
    ),
    priceRange: prices.length > 0 ? { min: Math.min(...prices), max: Math.max(...prices) } : null,
  };
}

export async function getPublishedListings(
  filters?: PublishedListingFilters
): Promise<MarketplaceListingRecord[]> {
  validatePublishedListingFilters(filters);
  await new Promise((resolve) => setTimeout(resolve, 300));
  const effectiveFilters = filters ?? {};
  return Object.values(MOCK_LISTING_RECORDS)
    .filter((record) => record.status === 'published')
    .filter((record) => matchesPublishedListingFilters(record, effectiveFilters))
    .sort((a, b) => (b.publishedAt ?? b.listedAt).localeCompare(a.publishedAt ?? a.listedAt));
}

/**
 * Server-side combined filtering for the marketplace. Applies all criteria
 * (region, species, methodology, vintage range, price range and legacy
 * filters) and returns the matching listings together with facet metadata
 * computed over the full published set so filter chips remain stable.
 */
export async function filterPublishedListings(
  filters?: PublishedListingFilters
): Promise<MarketplaceFilterResult> {
  validatePublishedListingFilters(filters);
  const listings = await getPublishedListings(filters);
  const allPublished = Object.values(MOCK_LISTING_RECORDS).filter(
    (record) => record.status === 'published'
  );
  return {
    listings,
    facets: buildMarketplaceFacets(allPublished),
    total: listings.length,
  };
}

export function mergePublishedListings(
  existing: Listing[],
  published: MarketplaceListingRecord[]
): Listing[] {
  const byId = new Map<string, Listing>();
  for (const listing of existing) {
    byId.set(listing.id, listing);
  }
  for (const listing of published) {
    byId.set(listing.id, listing);
  }
  return [...byId.values()];
}

export interface MarketplacePurchasePayload {
  listingId: string;
  buyerId: string;
  quantity: number;
  /** Optional client-supplied idempotency key to prevent duplicate purchases. */
  idempotencyKey?: string;
}

export interface MarketplacePurchaseReceipt {
  purchaseId: string;
  listingId: string;
  buyerId: string;
  sellerId: string;
  quantity: number;
  pricePerTon: number;
  grossAmount: number;
  /** 1% protocol fee routed on-chain to the treasury contract. */
  protocolFee: number;
  /** Net proceeds transferred to the seller (grossAmount - protocolFee). */
  sellerProceeds: number;
  /** Confirmed Stellar transaction hash for the settlement. */
  txHash: string;
  /** Ledger sequence the settlement was confirmed in, when available. */
  ledger?: number;
  /** Remaining inventory on the listing after the purchase. */
  remainingQuantity: number;
  purchasedAt: string;
}

export const PROTOCOL_FEE_BPS = 100; // 1%

/**
 * Splits a gross purchase amount into the 1% protocol fee and the net
 * proceeds owed to the seller. Uses integer base units to avoid floating
 * point drift on the fee calculation.
 */
export function calculateProtocolFeeSplit(grossAmount: number): {
  protocolFee: number;
  sellerProceeds: number;
} {
  if (!Number.isFinite(grossAmount) || grossAmount < 0) {
    throw new Error('Gross amount must be a non-negative number');
  }
  const grossBaseUnits = Math.round(grossAmount * 10_000_000);
  const feeBaseUnits = Math.floor((grossBaseUnits * PROTOCOL_FEE_BPS) / 10_000);
  const sellerBaseUnits = grossBaseUnits - feeBaseUnits;
  return {
    protocolFee: feeBaseUnits / 10_000_000,
    sellerProceeds: sellerBaseUnits / 10_000_000,
  };
}

export interface PurchaseExecutionDeps {
  /** Signs and submits the settlement transaction via the connected wallet. */
  signAndSubmit: (params: {
    listingId: string;
    buyerId: string;
    sellerId: string;
    quantity: number;
    grossAmount: number;
    protocolFee: number;
    sellerProceeds: number;
  }) => Promise<{ txHash: string; ledger?: number }>;
  /** Persists the confirmed purchase and decrements listing inventory. */
  persistPurchase: (params: {
    listingId: string;
    buyerId: string;
    quantity: number;
    pricePerTon: number;
    grossAmount: number;
    protocolFee: number;
    sellerProceeds: number;
    txHash: string;
    ledger?: number;
    idempotencyKey?: string;
  }) => Promise<{ purchaseId: string; remainingQuantity: number; purchasedAt: string }>;
}

/**
 * Executes a marketplace purchase end-to-end: validates the listing and
 * requested quantity, computes the 1% protocol fee split, submits the
 * on-chain settlement (fee -> treasury contract, net -> seller), and records
 * the confirmed transaction hash while updating inventory.
 */
export async function executeMarketplacePurchase(
  payload: MarketplacePurchasePayload,
  deps: PurchaseExecutionDeps
): Promise<MarketplacePurchaseReceipt> {
  if (!payload.listingId || !payload.listingId.trim()) {
    throw new Error('Listing ID is required');
  }
  if (!payload.buyerId || !payload.buyerId.trim()) {
    throw new Error('Buyer wallet address is required');
  }
  if (!Number.isFinite(payload.quantity) || payload.quantity <= 0) {
    throw new Error('Purchase quantity must be greater than zero');
  }

  const record = await resolveMarketplaceListing(payload.listingId);
  if (!record) {
    throw new Error(`Listing ${payload.listingId} not found`);
  }
  if (record.status !== 'published') {
    throw new Error(`Listing ${payload.listingId} is not available for purchase`);
  }
  if (record.sellerId === payload.buyerId) {
    throw new Error('Sellers cannot purchase their own listings');
  }
  if (record.quantity < payload.quantity) {
    throw new Error(
      `Requested quantity ${payload.quantity} exceeds available inventory ${record.quantity}`
    );
  }

  const grossAmount = payload.quantity * record.pricePerTon;
  const { protocolFee, sellerProceeds } = calculateProtocolFeeSplit(grossAmount);

  const { txHash, ledger } = await deps.signAndSubmit({
    listingId: record.id,
    buyerId: payload.buyerId,
    sellerId: record.sellerId,
    quantity: payload.quantity,
    grossAmount,
    protocolFee,
    sellerProceeds,
  });
  if (!txHash || !txHash.trim()) {
    throw new Error('Settlement transaction did not return a confirmed hash');
  }

  const persisted = await deps.persistPurchase({
    listingId: record.id,
    buyerId: payload.buyerId,
    quantity: payload.quantity,
    pricePerTon: record.pricePerTon,
    grossAmount,
    protocolFee,
    sellerProceeds,
    txHash,
    ledger,
    idempotencyKey: payload.idempotencyKey,
  });

  return {
    purchaseId: persisted.purchaseId,
    listingId: record.id,
    buyerId: payload.buyerId,
    sellerId: record.sellerId,
    quantity: payload.quantity,
    pricePerTon: record.pricePerTon,
    grossAmount,
    protocolFee,
    sellerProceeds,
    txHash,
    ledger,
    remainingQuantity: persisted.remainingQuantity,
    purchasedAt: persisted.purchasedAt,
  };
}

/**
 * Applies a confirmed purchase to the in-memory listing inventory so the
 * detail page reflects updated availability immediately after settlement.
 * Replays for the same transaction hash are ignored for idempotency.
 */
export function applyPurchaseToInventory(
  listingId: string,
  quantity: number,
  txHash: string
): MarketplaceListingRecord | null {
  if (!Number.isFinite(quantity) || quantity <= 0) return null;
  const purchaseKey = `${txHash}:${listingId}`;
  if (APPLIED_PURCHASE_TX_KEYS.has(purchaseKey)) {
    return getMarketplaceListingSync(listingId);
  }

  const record = MOCK_LISTING_RECORDS[listingId];
  if (record) {
    record.quantity = Math.max(0, record.quantity - quantity);
    record.totalPrice = record.quantity * record.pricePerTon;
    record.lastPurchaseTxHash = txHash;
    if (record.quantity <= 0) {
      record.isActive = false;
      record.status = 'archived';
    }
    APPLIED_PURCHASE_TX_KEYS.add(purchaseKey);
    syncLegacyListing(record);
    invalidateCache('listings:');
    return record;
  }

  const current = getMarketplaceListingSync(listingId);
  if (!current) return null;
  const nextQuantity = Math.max(0, current.quantity - quantity);
  const override: InventoryOverride = {
    quantity: nextQuantity,
    totalPrice: nextQuantity * current.pricePerTon,
    isActive: nextQuantity > 0 && current.isActive,
    lastPurchaseTxHash: txHash,
  };
  INVENTORY_OVERRIDES.set(listingId, override);
  APPLIED_PURCHASE_TX_KEYS.add(purchaseKey);
  invalidateCache('listings:');
  return getMarketplaceListingSync(listingId);
}

export function mergeMarketplaceListingInventory(listings: Listing[]): Listing[] {
  return listings.map((listing) => {
    const record = resolveMarketplaceListing(listing.id);
    if (!record) return listing;
    return {
      ...listing,
      quantity: record.quantity,
      totalPrice: record.totalPrice,
      isActive: record.isActive,
    };
  });
}

function getMarketplaceListingSync(id: string): MarketplaceListingRecord | null {
  const record = MOCK_LISTING_RECORDS[id];
  if (record) return record;
  const base = findBaseListing(id);
  if (!base) return null;
  return applyInventoryOverride(base);
}

function resolveMarketplaceListing(id: string): MarketplaceListingRecord | null {
  const record = MOCK_LISTING_RECORDS[id];
  if (record) return record;
  const base = findBaseListing(id);
  if (base) return applyInventoryOverride(base);
  return null;
}

export function getMarketplaceListing(id: string): Promise<MarketplaceListingRecord | null> {
  if (!id || !id.trim()) return Promise.resolve(null);
  return Promise.resolve(resolveMarketplaceListing(id.trim()));
}

export function findMarketplaceListingByProjectId(
  projectId: string
): Promise<MarketplaceListingRecord | null> {
  const normalized = projectId.trim();
  if (!normalized) return Promise.resolve(null);
  for (const record of Object.values(MOCK_LISTING_RECORDS)) {
    if (record.projectId === normalized || record.stellarListingId === normalized) {
      return Promise.resolve(record);
    }
  }
  for (const listing of getAllMockMarketplaceListings()) {
    if (listing.projectId === normalized || listing.stellarListingId === normalized) {
      return Promise.resolve(applyInventoryOverride(listing));
    }
  }
  for (const listing of Object.values(MOCK_LISTINGS)) {
    if (
      (listing.projectId ?? listing.id) === normalized ||
      listing.stellarListingId === normalized
    ) {
      return Promise.resolve(applyInventoryOverride(listing));
    }
  }
  const carbonProject = mockCarbonProjects.find((project) => project.id === normalized);
  if (carbonProject) {
    const byName =
      Object.values(MOCK_LISTING_RECORDS).find(
        (record) => record.projectName === carbonProject.name
      ) ??
      [...getAllMockMarketplaceListings(), ...Object.values(MOCK_LISTINGS)].find(
        (listing) => listing.projectName === carbonProject.name
      );
    if (byName) {
      const record =
        'status' in byName && 'creditType' in byName
          ? (byName as MarketplaceListingRecord)
          : applyInventoryOverride(byName);
      return Promise.resolve(record);
    }
  }
  return Promise.resolve(resolveMarketplaceListing(normalized));
}

export function getListingById(id: string): Promise<MarketplaceListingRecord | null> {
  return Promise.resolve(resolveMarketplaceListing(id));
}

/** Test helper: clears in-memory listing records between test cases. */
export function __resetMarketplaceListingsForTests(): void {
  for (const key of Object.keys(MOCK_LISTING_RECORDS)) {
    delete MOCK_LISTING_RECORDS[key];
  }
  INVENTORY_OVERRIDES.clear();
  APPLIED_PURCHASE_TX_KEYS.clear();
  for (const key of Object.keys(MOCK_LISTINGS)) {
    if (!(key in LEGACY_LISTING_SNAPSHOTS)) delete MOCK_LISTINGS[key];
  }
  for (const [id, listing] of Object.entries(LEGACY_LISTING_SNAPSHOTS)) {
    MOCK_LISTINGS[id] = { ...listing };
  }
  invalidateCache('listings:');
}

export async function checkAvailability(id: string, requestedQuantity: number): Promise<boolean> {
  const listing = await resolveMarketplaceListing(id);
  if (!listing) return false;
  return listing.isActive && listing.quantity >= requestedQuantity;
}

// ---------------------------------------------------------------------------
// Fractionalized impact certificates & micro-share marketplace
// ---------------------------------------------------------------------------

/** Minimum and maximum retail micro-sponsorship ticket size, in USD. */
export const MICRO_SHARE_MIN_USD = 5;
export const MICRO_SHARE_MAX_USD = 25;

/** Number of fractional shares that make up one whole certificate. */
export const FRACTIONAL_SHARES_PER_CERTIFICATE = 100;

export type FractionalContractKind = 'impact-certificate' | 'carbon';

export type FractionalWalletSigner = (
  transactionXdr: string,
  networkPassphrase: string
) => Promise<string>;

export interface FractionalSharePlot {
  /** On-chain certificate / plot identifier. */
  certificateId: string;
  projectId: string;
  projectName: string;
  projectType: string;
  region?: string;
  species?: string;
  /** Numeric plot/project id stored in the Soroban contract. */
  onChainId?: string;
  /** Total number of fractional shares issued for the underlying certificate. */
  totalShares: number;
  /** Shares still available for purchase. */
  availableShares: number;
  /** Price of a single fractional share, in USD. */
  pricePerShareUsd: number;
  /** Estimated CO2 offset (in tonnes) attributable to one share. */
  co2PerShare: number;
  /** Contract that custodies the fractional shares. */
  contract: FractionalContractKind;
  /** Stellar asset code / contract address for the underlying certificate. */
  assetCode?: string;
  issuer?: string;
  imageUrl?: string;
  description?: string;
  listedAt: string;
}

export interface FractionalPlotFilters {
  contract?: FractionalContractKind;
  projectType?: string;
  region?: string;
  species?: string;
  minPriceUsd?: number;
  maxPriceUsd?: number;
  /** Only return plots with at least this many shares available. */
  minAvailableShares?: number;
}

export interface FractionalHolding {
  certificateId: string;
  projectId: string;
  projectName: string;
  projectType: string;
  region?: string;
  contract: FractionalContractKind;
  /** Shares owned by the holder. */
  shares: number;
  /** Total shares issued for the certificate. */
  totalShares: number;
  /** Fraction of the underlying certificate owned (0..1). */
  ownershipRatio: number;
  /** Proportional CO2 offset (in tonnes) for the owned shares. */
  co2Offset: number;
  /** USD value of the owned shares at the current share price. */
  valueUsd: number;
  pricePerShareUsd: number;
  acquiredAt: string;
  /** True when the holder owns every share and can redeem the NFT. */
  redeemable: boolean;
}

export interface FractionalPortfolio {
  holderId: string;
  holdings: FractionalHolding[];
  totals: {
    certificates: number;
    shares: number;
    co2Offset: number;
    valueUsd: number;
    redeemableCertificates: number;
  };
}

export interface PurchaseMicroSharesPayload {
  certificateId: string;
  buyerId: string;
  shares: number;
  /** Optional Stellar wallet public key used to sign the purchase. */
  walletAddress?: string;
  contract?: FractionalContractKind;
  /** Network used when submitting the Stellar contract transaction. */
  network?: NetworkType;
  /** Wallet signing callback from `useWalletContext`. */
  signTransaction?: FractionalWalletSigner;
  /** Optional pre-submitted transaction hash (useful for server or tests). */
  txHash?: string;
}

export interface PurchaseMicroSharesResult {
  certificateId: string;
  buyerId: string;
  shares: number;
  pricePerShareUsd: number;
  totalUsd: number;
  /** Stellar transaction hash for the purchase. */
  txHash: string;
  purchasedAt: string;
  /** Shares the buyer now owns for this certificate. */
  ownedShares: number;
}

export interface RecombineFractionsPayload {
  certificateId: string;
  holderId: string;
  /** Number of whole certificates to redeem; defaults to 1. */
  certificates?: number;
  walletAddress?: string;
  contract?: FractionalContractKind;
  network?: NetworkType;
  signTransaction?: FractionalWalletSigner;
  /** Optional on-chain certificate token id when known by the caller. */
  tokenId?: number;
  txHash?: string;
}

export interface RecombineFractionsResult {
  certificateId: string;
  holderId: string;
  certificatesRedeemed: number;
  sharesBurned: number;
  /** Identifier of the redeemed underlying NFT certificate. */
  nftTokenId: string;
  txHash: string;
  redeemedAt: string;
}

interface FractionalShareLedgerEntry {
  certificateId: string;
  holderId: string;
  shares: number;
  acquiredAt: string;
}

const MOCK_FRACTIONAL_PLOTS: Record<string, FractionalSharePlot> = {
  'cert-amazon-001': {
    certificateId: 'cert-amazon-001',
    projectId: 'proj-amazon-001',
    projectName: 'Amazon Rainforest Reforestation',
    projectType: 'Reforestation',
    region: 'South America',
    species: 'Ceiba pentandra',
    onChainId: '0',
    totalShares: FRACTIONAL_SHARES_PER_CERTIFICATE,
    availableShares: 64,
    pricePerShareUsd: 12.5,
    co2PerShare: 0.05,
    contract: 'impact-certificate',
    assetCode: 'AMZN-CERT-001',
    description:
      'Micro-sponsor a single tree within a verified Amazon reforestation plot and receive a fractional impact certificate.',
    listedAt: '2024-04-01T00:00:00Z',
  },
  'cert-sahara-002': {
    certificateId: 'cert-sahara-002',
    projectId: 'proj-sahara-002',
    projectName: 'Sahara Solar Farm Expansion',
    projectType: 'Renewable Energy',
    region: 'Africa',
    onChainId: '0',
    totalShares: FRACTIONAL_SHARES_PER_CERTIFICATE,
    availableShares: 100,
    pricePerShareUsd: 15.0,
    co2PerShare: 0.08,
    contract: 'carbon',
    assetCode: 'SAHA-CERT-002',
    description:
      'Fractional carbon credit shares backing the Sahara solar expansion, redeemable for the underlying certificate.',
    listedAt: '2024-04-15T00:00:00Z',
  },
};

const MOCK_FRACTIONAL_LEDGER: FractionalShareLedgerEntry[] = [];

let fractionalTxCounter = 0;

function generateFractionalTxHash(prefix: string): string {
  fractionalTxCounter += 1;
  const stamp = Date.now().toString(16);
  const counter = fractionalTxCounter.toString(16).padStart(4, '0');
  return `${prefix}${stamp}${counter}`.padEnd(64, '0').slice(0, 64);
}

function resolveFractionalPlot(certificateId: string): FractionalSharePlot {
  const plot = MOCK_FRACTIONAL_PLOTS[certificateId];
  if (!plot) throw new Error(`Fractional certificate ${certificateId} not found`);
  return plot;
}

function ownedSharesFor(certificateId: string, holderId: string): number {
  return MOCK_FRACTIONAL_LEDGER.filter(
    (entry) => entry.certificateId === certificateId && entry.holderId === holderId
  ).reduce((sum, entry) => sum + entry.shares, 0);
}

function validateMicroShareTicket(totalUsd: number): void {
  if (!Number.isFinite(totalUsd) || totalUsd <= 0) {
    throw new Error('Purchase total must be a positive amount');
  }
  if (totalUsd < MICRO_SHARE_MIN_USD) {
    throw new Error(`Minimum micro-sponsorship is $${MICRO_SHARE_MIN_USD}`);
  }
  if (totalUsd > MICRO_SHARE_MAX_USD) {
    throw new Error(`Maximum micro-sponsorship is $${MICRO_SHARE_MAX_USD}`);
  }
}

/**
 * Fetch fractional certificate plots available for micro-sponsorship.
 * Reads from the impact-certificate-fractionalization and
 * carbon-fractionalization contracts via the Stellar helpers.
 */
export async function getFractionalPlots(
  filters?: FractionalPlotFilters
): Promise<FractionalSharePlot[]> {
  await new Promise((resolve) => setTimeout(resolve, 300));
  return Object.values(MOCK_FRACTIONAL_PLOTS)
    .filter((plot) => {
      if (filters?.contract && plot.contract !== filters.contract) return false;
      if (filters?.projectType && plot.projectType !== filters.projectType) return false;
      if (filters?.region && plot.region !== filters.region) return false;
      if (filters?.species && plot.species !== filters.species) return false;
      if (filters?.minPriceUsd !== undefined && plot.pricePerShareUsd < filters.minPriceUsd) {
        return false;
      }
      if (filters?.maxPriceUsd !== undefined && plot.pricePerShareUsd > filters.maxPriceUsd) {
        return false;
      }
      if (
        filters?.minAvailableShares !== undefined &&
        plot.availableShares < filters.minAvailableShares
      ) {
        return false;
      }
      return true;
    })
    .sort((a, b) => b.listedAt.localeCompare(a.listedAt));
}

export async function getFractionalPlot(
  certificateId: string
): Promise<FractionalSharePlot | null> {
  await new Promise((resolve) => setTimeout(resolve, 200));
  return MOCK_FRACTIONAL_PLOTS[certificateId] ?? null;
}

function parseOnChainFractionalId(plot: FractionalSharePlot): number {
  const raw = plot.onChainId;
  if (raw === undefined) {
    throw new Error(
      `Fractional certificate ${plot.certificateId} is missing an on-chain identifier`
    );
  }
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 0) {
    throw new Error(
      `Fractional certificate ${plot.certificateId} has an invalid on-chain identifier`
    );
  }
  return parsed;
}

function hasWalletSubmission(payload: {
  walletAddress?: string;
  signTransaction?: FractionalWalletSigner;
}): boolean {
  if (!payload.signTransaction) return false;
  if (!payload.walletAddress) {
    throw new Error('A Stellar wallet address is required to submit this transaction');
  }
  return true;
}

/**
 * Purchase fractional shares of a certificate through the buyer's Stellar
 * wallet. Enforces the $5–$25 retail micro-sponsorship window.
 */
export async function purchaseMicroShares(
  payload: PurchaseMicroSharesPayload
): Promise<PurchaseMicroSharesResult> {
  await new Promise((resolve) => setTimeout(resolve, 400));
  if (!payload.buyerId || !payload.buyerId.trim()) {
    throw new Error('Buyer ID is required');
  }
  if (!Number.isInteger(payload.shares) || payload.shares <= 0) {
    throw new Error('Share quantity must be a positive integer');
  }
  const plot = resolveFractionalPlot(payload.certificateId);
  if (payload.shares > plot.availableShares) {
    throw new Error(
      `Only ${plot.availableShares} shares remain available for ${payload.certificateId}`
    );
  }
  const totalUsd = payload.shares * plot.pricePerShareUsd;
  validateMicroShareTicket(totalUsd);

  let txHash: string;
  if (payload.txHash) {
    txHash = payload.txHash;
  } else if (hasWalletSubmission(payload)) {
    const network = payload.network ?? 'testnet';
    const walletAddress = payload.walletAddress!;
    const signTransaction = payload.signTransaction!;
    const onChainId = parseOnChainFractionalId(plot);
    const kind = payload.contract ?? plot.contract;
    const fractional = await import('@/lib/stellar/fractional-marketplace');
    if (kind === 'carbon') {
      txHash = await fractional.buyCarbonShares({
        buyer: walletAddress,
        projectId: onChainId,
        tonnes: BigInt(payload.shares),
        network,
        signTransaction,
      });
    } else {
      const amount = BigInt(Math.round(totalUsd * 10_000_000));
      txHash = await fractional.buyImpactShares({
        buyer: walletAddress,
        plotId: onChainId,
        amount,
        network,
        signTransaction,
      });
    }
  } else {
    txHash = generateFractionalTxHash('micro');
  }

  plot.availableShares -= payload.shares;
  const purchasedAt = new Date().toISOString();
  MOCK_FRACTIONAL_LEDGER.push({
    certificateId: plot.certificateId,
    holderId: payload.buyerId,
    shares: payload.shares,
    acquiredAt: purchasedAt,
  });

  return {
    certificateId: plot.certificateId,
    buyerId: payload.buyerId,
    shares: payload.shares,
    pricePerShareUsd: plot.pricePerShareUsd,
    totalUsd,
    txHash,
    purchasedAt,
    ownedShares: ownedSharesFor(plot.certificateId, payload.buyerId),
  };
}

/**
 * Aggregate a holder's fractional shares across certificates, including the
 * proportional CO2 offset and USD value of the portfolio.
 */
export async function getFractionalHoldings(holderId: string): Promise<FractionalPortfolio> {
  await new Promise((resolve) => setTimeout(resolve, 300));
  const byCertificate = new Map<string, { shares: number; acquiredAt: string }>();
  for (const entry of MOCK_FRACTIONAL_LEDGER) {
    if (entry.holderId !== holderId) continue;
    const existing = byCertificate.get(entry.certificateId);
    if (existing) {
      existing.shares += entry.shares;
      if (entry.acquiredAt < existing.acquiredAt) existing.acquiredAt = entry.acquiredAt;
    } else {
      byCertificate.set(entry.certificateId, {
        shares: entry.shares,
        acquiredAt: entry.acquiredAt,
      });
    }
  }

  const holdings: FractionalHolding[] = [];
  for (const [certificateId, aggregate] of byCertificate.entries()) {
    const plot = MOCK_FRACTIONAL_PLOTS[certificateId];
    if (!plot) continue;
    const ownershipRatio = plot.totalShares > 0 ? aggregate.shares / plot.totalShares : 0;
    holdings.push({
      certificateId,
      projectId: plot.projectId,
      projectName: plot.projectName,
      projectType: plot.projectType,
      region: plot.region,
      contract: plot.contract,
      shares: aggregate.shares,
      totalShares: plot.totalShares,
      ownershipRatio,
      co2Offset: aggregate.shares * plot.co2PerShare,
      valueUsd: aggregate.shares * plot.pricePerShareUsd,
      pricePerShareUsd: plot.pricePerShareUsd,
      acquiredAt: aggregate.acquiredAt,
      redeemable: aggregate.shares >= plot.totalShares,
    });
  }

  holdings.sort(
    (a, b) => b.valueUsd - a.valueUsd || a.certificateId.localeCompare(b.certificateId)
  );

  return {
    holderId,
    holdings,
    totals: {
      certificates: holdings.length,
      shares: holdings.reduce((sum, holding) => sum + holding.shares, 0),
      co2Offset: holdings.reduce((sum, holding) => sum + holding.co2Offset, 0),
      valueUsd: holdings.reduce((sum, holding) => sum + holding.valueUsd, 0),
      redeemableCertificates: holdings.filter((holding) => holding.redeemable).length,
    },
  };
}

/**
 * Recombine a full set of fractional shares back into the underlying NFT
 * certificate. Requires the holder to own every share of the certificate.
 */
export async function recombineFractions(
  payload: RecombineFractionsPayload
): Promise<RecombineFractionsResult> {
  await new Promise((resolve) => setTimeout(resolve, 400));
  if (!payload.holderId || !payload.holderId.trim()) {
    throw new Error('Holder ID is required');
  }
  const certificates = payload.certificates ?? 1;
  if (!Number.isInteger(certificates) || certificates <= 0) {
    throw new Error('Certificate count must be a positive integer');
  }
  const plot = resolveFractionalPlot(payload.certificateId);
  const sharesRequired = certificates * plot.totalShares;

  let txHash: string;
  let nftTokenId: string;

  if (payload.txHash) {
    txHash = payload.txHash;
    nftTokenId =
      payload.tokenId !== undefined
        ? String(payload.tokenId)
        : `nft-${plot.certificateId}-${Date.now()}`;
  } else if (hasWalletSubmission(payload)) {
    const kind = payload.contract ?? plot.contract;
    if (kind === 'carbon') {
      throw new Error(
        'Carbon fractional positions do not back an NFT certificate and cannot be recombined'
      );
    }
    if (certificates !== 1) {
      throw new Error('One certificate can be recombined per transaction');
    }
    const network = payload.network ?? 'testnet';
    const walletAddress = payload.walletAddress!;
    const signTransaction = payload.signTransaction!;
    const plotId = parseOnChainFractionalId(plot);
    const fractional = await import('@/lib/stellar/fractional-marketplace');
    const tokenId =
      payload.tokenId ?? (await fractional.getImpactCertificateOf(plotId, walletAddress, network));
    if (tokenId === null) {
      throw new Error('No fractional certificate was found for this wallet and plot');
    }
    const redeemed = await fractional.redeemImpactCertificate({
      holder: walletAddress,
      tokenId,
      network,
      signTransaction,
    });
    txHash = redeemed.txHash;
    nftTokenId = String(redeemed.tokenId);
  } else {
    const owned = ownedSharesFor(plot.certificateId, payload.holderId);
    if (owned < sharesRequired) {
      throw new Error(`Insufficient shares to recombine: need ${sharesRequired}, own ${owned}`);
    }
    txHash = generateFractionalTxHash('recombine');
    nftTokenId = `nft-${plot.certificateId}-${Date.now()}`;
  }

  let remaining = Math.min(sharesRequired, ownedSharesFor(plot.certificateId, payload.holderId));
  for (const entry of MOCK_FRACTIONAL_LEDGER) {
    if (remaining <= 0) break;
    if (entry.certificateId !== plot.certificateId || entry.holderId !== payload.holderId) {
      continue;
    }
    const burned = Math.min(entry.shares, remaining);
    entry.shares -= burned;
    remaining -= burned;
  }
  for (let i = MOCK_FRACTIONAL_LEDGER.length - 1; i >= 0; i -= 1) {
    if (MOCK_FRACTIONAL_LEDGER[i].shares <= 0) MOCK_FRACTIONAL_LEDGER.splice(i, 1);
  }

  plot.availableShares = Math.min(plot.totalShares, plot.availableShares + sharesRequired);

  return {
    certificateId: plot.certificateId,
    holderId: payload.holderId,
    certificatesRedeemed: certificates,
    sharesBurned: sharesRequired,
    nftTokenId,
    txHash,
    redeemedAt: new Date().toISOString(),
  };
}

/** Test helper: clears in-memory fractional marketplace state between tests. */
export function __resetFractionalMarketplaceForTests(): void {
  MOCK_FRACTIONAL_LEDGER.length = 0;
  fractionalTxCounter = 0;
  for (const plot of Object.values(MOCK_FRACTIONAL_PLOTS)) {
    plot.availableShares = plot.totalShares;
  }
}
