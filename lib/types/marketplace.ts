/**
 * TypeScript type definitions for marketplace listings
 *
 * This file contains all type definitions for the marketplace feature including:
 * - MarketplaceListing: Core listing data structure
 * - MarketplaceListResponse: API response for marketplace listings
 * - Component prop interfaces for marketplace components
 *
 * Requirements: Issue #23 - Marketplace Listings
 */

import type { SellerTrustScore } from '@/lib/marketplace/seller-trust-score';

export type ProjectType =
  | 'Reforestation'
  | 'Renewable Energy'
  | 'Mangrove Restoration'
  | 'Sustainable Agriculture'
  | 'Other';

export type VerificationStatus =
  'Gold Standard' | 'Verra (VCS)' | 'Climate Action Reserve' | 'Plan Vivo' | 'Pending';

export type FundingStatus = 'Open' | 'Closing Soon' | 'Fully Funded';

export type SortOption =
  | 'price-asc'
  | 'price-desc'
  | 'date-newest'
  | 'date-oldest'
  | 'alphabetical'
  | 'funded'
  | 'ending-soon';

/**
 * Discriminator for the kind of marketplace listing
 */
export type ListingKind = 'fixed' | 'auction';

/**
 * Lifecycle status of an auction
 */
export type AuctionStatus = 'scheduled' | 'active' | 'ended' | 'cancelled' | 'settled';

/**
 * Status of an individual bid
 */
export type BidStatus = 'active' | 'outbid' | 'winning' | 'won' | 'lost' | 'withdrawn';

/**
 * Auction for carbon credits - competitive bidding with transparent price discovery
 */
export interface Auction {
  /** Unique identifier for the auction */
  id: string;

  /** Identifier of the underlying marketplace listing */
  listingId: string;

  /** Seller's public key or identifier */
  sellerId: string;

  /** Seller's display name */
  sellerName: string;

  /** Computed seller trust score & verification status (optional when loaded live) */
  sellerTrustScore?: SellerTrustScore;

  /** Project name */
  projectName: string;

  /** Project type/category */
  projectType: ProjectType;

  /** Quantity of credits being auctioned (in tons CO₂) */
  quantity: number;

  /** Minimum acceptable bid per ton in USD (reserve price) */
  reservePrice: number;

  /** Current highest bid per ton in USD (null if no bids) */
  currentHighestBid: number | null;

  /** Number of bids placed */
  bidCount: number;

  /** Current auction status */
  status: AuctionStatus;

  /** ISO 8601 date string when the auction starts */
  startsAt: string;

  /** ISO 8601 date string when the auction ends */
  endsAt: string;

  /** Whether the reserve price has been met */
  reserveMet: boolean;

  /** Verification standard */
  verificationStatus: VerificationStatus;

  /** Vintage year of the credits */
  vintageYear: number;

  /** Project location */
  location: string;
}

/**
 * A single bid placed on an auction
 */
export interface Bid {
  /** Unique identifier for the bid */
  id: string;

  /** Identifier of the auction the bid belongs to */
  auctionId: string;

  /** Bidder's public key or identifier */
  bidderId: string;

  /** Bidder's display name */
  bidderName: string;

  /** Bid amount per ton in USD */
  bidPerTon: number;

  /** Total bid amount for the full quantity */
  totalAmount: number;

  /** Quantity of credits the bid covers (in tons CO₂) */
  quantity: number;

  /** Current status of the bid */
  status: BidStatus;

  /** ISO 8601 date string when the bid was placed */
  placedAt: string;
}

/**
 * Input for creating a new auction
 */
export interface CreateAuctionInput {
  /** Identifier of the listing to auction */
  listingId: string;

  /** Quantity of credits to auction (in tons CO₂) */
  quantity: number;

  /** Minimum acceptable bid per ton in USD */
  reservePrice: number;

  /** ISO 8601 date string when the auction should start */
  startsAt: string;

  /** ISO 8601 date string when the auction should end */
  endsAt: string;
}

/**
 * Input for placing a bid on an auction
 */
export interface PlaceBidInput {
  /** Identifier of the auction to bid on */
  auctionId: string;

  /** Bid amount per ton in USD */
  bidPerTon: number;

  /** Quantity of credits to bid on (in tons CO₂) */
  quantity: number;
}

/**
 * API response structure for auctions endpoint
 */
export interface AuctionListResponse {
  /** Array of auctions */
  auctions: Auction[];

  /** Pagination metadata */
  pagination: {
    /** Current page number (1-indexed) */
    currentPage: number;

    /** Total number of pages */
    totalPages: number;

    /** Total number of auctions across all pages */
    totalAuctions: number;

    /** Number of auctions per page */
    auctionsPerPage: number;
  };
}

/**
 * Result of resolving (settling) an auction
 */
export interface AuctionResolution {
  /** Identifier of the resolved auction */
  auctionId: string;

  /** Identifier of the winning bid (null if reserve not met) */
  winningBidId: string | null;

  /** Identifier of the winning bidder (null if reserve not met) */
  winnerId: string | null;

  /** Winning price per ton in USD (null if reserve not met) */
  winningPricePerTon: number | null;

  /** Whether the reserve price was met */
  reserveMet: boolean;

  /** ISO 8601 date string when the auction was resolved */
  resolvedAt: string;
}

/**
 * Granularity for historical carbon data queries
 */
export type HistoricalGranularity = 'day' | 'week' | 'month' | 'quarter' | 'year';

/**
 * Query parameters for historical carbon data
 */
export interface HistoricalCarbonQuery {
  /** ISO 8601 date string for the start of the range */
  from: string;

  /** ISO 8601 date string for the end of the range */
  to: string;

  /** Aggregation granularity */
  granularity: HistoricalGranularity;

  /** Optional region filter */
  region?: string;

  /** Optional project type filter */
  projectType?: ProjectType;
}

/**
 * A single historical price data point
 */
export interface HistoricalPricePoint {
  /** ISO 8601 date string for the data point */
  date: string;

  /** Average price per ton in USD */
  averagePrice: number;

  /** Minimum price per ton in USD */
  minPrice: number;

  /** Maximum price per ton in USD */
  maxPrice: number;

  /** Volume of credits traded (in tons CO₂) */
  volume: number;
}

/**
 * Historical performance data for a project
 */
export interface ProjectPerformancePoint {
  /** Project identifier */
  projectId: string;

  /** Project name */
  projectName: string;

  /** Project type/category */
  projectType: ProjectType;

  /** Region of the project */
  region: string;

  /** Credits issued (in tons CO₂) */
  creditsIssued: number;

  /** Credits retired (in tons CO₂) */
  creditsRetired: number;

  /** Average price per ton in USD */
  averagePrice: number;
}

/**
 * Historical buyer trend data point
 */
export interface BuyerTrendPoint {
  /** ISO 8601 date string for the data point */
  date: string;

  /** Region the trend applies to */
  region: string;

  /** Number of unique buyers */
  buyerCount: number;

  /** Volume purchased (in tons CO₂) */
  volume: number;

  /** Average purchase price per ton in USD */
  averagePrice: number;
}

/**
 * Historical price series for a single region or project type
 */
export interface HistoricalPriceSeries {
  /** Region or project type label the series applies to */
  label: string;

  /** Ordered price data points */
  points: HistoricalPricePoint[];
}

/**
 * Historical performance summary for a project
 */
export interface HistoricalProjectPerformance extends ProjectPerformancePoint {
  /** ISO 8601 date string for the start of the reporting period */
  periodStart: string;

  /** ISO 8601 date string for the end of the reporting period */
  periodEnd: string;
}

/**
 * Historical buyer trend summary for a region
 */
export interface HistoricalBuyerTrend extends BuyerTrendPoint {
  /** Project type the trend applies to (null means all types) */
  projectType: ProjectType | null;
}

/**
 * API response structure for historical carbon data endpoint
 */
export interface HistoricalCarbonResponse {
  /** Historical price series */
  prices: HistoricalPricePoint[];

  /** Per-project performance data */
  projectPerformance: ProjectPerformancePoint[];

  /** Buyer trend data */
  buyerTrends: BuyerTrendPoint[];

  /** Price breakdown keyed by region */
  byRegion: Record<string, HistoricalPricePoint[]>;

  /** Price breakdown keyed by project type */
  byProjectType: Record<ProjectType, HistoricalPricePoint[]>;
}

/**
 * API response structure for the historical carbon data endpoint
 * (alias with richer series/performance/trend shapes)
 */
export interface HistoricalCarbonDataResponse {
  /** Historical price series */
  prices: HistoricalPricePoint[];

  /** Price series grouped by region */
  priceSeries: HistoricalPriceSeries[];

  /** Per-project performance data */
  projectPerformance: HistoricalProjectPerformance[];

  /** Buyer trend data */
  buyerTrends: HistoricalBuyerTrend[];

  /** Price breakdown keyed by region */
  byRegion: Record<string, HistoricalPricePoint[]>;

  /** Price breakdown keyed by project type */
  byProjectType: Record<ProjectType, HistoricalPricePoint[]>;
}

/**
 * Supported certification registry providers
 */
export type CertificationProviderName = 'Verra' | 'Gold Standard';

/**
 * Certification registry provider identifier used by the marketplace UI
 */
export type CertificationProvider = CertificationProviderName;

/**
 * Certification status surfaced in the marketplace UI
 */
export type CertificationStatus =
  | 'certified'
  | 'pending'
  | 'expiring-soon'
  | 'expired'
  | 'revoked'
  | 'unverified';

/**
 * Verification state of a certification record
 */
export type CertificationVerificationState =
  | 'unverified'
  | 'pending'
  | 'verified'
  | 'expired'
  | 'revoked';

/**
 * Summary of a certification renewal document
 */
export interface RenewalDocumentSummary {
  /** Unique identifier for the document */
  id: string;

  /** Display name of the document */
  name: string;

  /** Certification provider the document belongs to */
  provider: CertificationProviderName;

  /** ISO 8601 date string when the document was issued */
  issuedAt: string;

  /** ISO 8601 date string when the document expires */
  expiresAt: string;

  /** Whether the document is due for renewal */
  renewalDue: boolean;

  /** Current verification state */
  verificationState: CertificationVerificationState;
}

/**
 * Lifecycle status of a marketplace listing in the create-and-publish flow
 */
export type ListingStatus = 'draft' | 'pending' | 'published' | 'failed';

/**
 * Type of carbon credit being listed
 */
export type CreditType =
  | 'Avoidance'
  | 'Removal'
  | 'Reduction'
  | 'Sequestration'
  | 'Renewable Energy';

/**
 * Verification method used to certify the carbon credits
 */
export type VerificationMethod =
  | 'Third-Party Audit'
  | 'Satellite Monitoring'
  | 'On-Site Inspection'
  | 'Registry Verification'
  | 'Self-Reported';

/**
 * Form values for creating a new carbon credit listing
 */
export interface CreateListingFormValues {
  /** Type of carbon credit being listed */
  creditType: CreditType;

  /** Quantity of credits to list (in tons CO₂) */
  quantity: number;

  /** Price per ton in USD */
  pricePerTon: number;

  /** Verification method used to certify the credits */
  verificationMethod: VerificationMethod;

  /** Identifier of the verified project the credits originate from */
  projectId: string;

  /** Display name of the project */
  projectName: string;

  /** Vintage year of the credits */
  vintageYear: number;

  /** Project location */
  location: string;
}

/**
 * Payload sent to the API layer when creating and publishing a listing
 */
export type CreateListingPayload = CreateListingFormValues & {
  /** Seller's public key or identifier */
  sellerId: string;

  /** Seller's display name */
  sellerName: string;

  /** Project type/category */
  projectType: ProjectType;

  /** Verification standard */
  verificationStatus: VerificationStatus;

  /** ISO 8601 date string when the listing closes */
  closingAt: string;
};

/**
 * Core marketplace listing data structure
 */
export interface MarketplaceListing {
  /** Unique identifier for the listing */
  id: string;

  /** Seller's public key or identifier */
  sellerId: string;

  /** Seller's display name */
  sellerName: string;

  /** Computed seller trust score & verification status (optional when loaded live) */
  sellerTrustScore?: SellerTrustScore;

  /** Project name */
  projectName: string;

  /** Project type/category */
  projectType: ProjectType;

  /** Quantity of credits available (in tons CO₂) */
  quantity: number;

  /** Price per ton in USD */
  pricePerTon: number;

  /** Total price for all credits */
  totalPrice: number;

  /** Vintage year of the credits */
  vintageYear: number;

  /** Verification standard */
  verificationStatus: VerificationStatus;

  /** Funding status for the listing */
  fundingStatus: FundingStatus;

  /** ISO 8601 date string when the listing was created */
  listedAt: string;

  /** ISO 8601 date string when the listing closes */
  closingAt: string;

  /** Project location */
  location: string;

  /** Whether the listing is still active */
  isActive: boolean;

  /** Discriminator for the kind of listing (fixed price or auction) */
  listingKind: ListingKind;

  /** Current highest bid per ton in USD (auction listings only) */
  currentHighestBid?: number | null;

  /** Number of bids placed (auction listings only) */
  bidCount?: number;

  /** ISO 8601 date string when the auction ends (auction listings only) */
  endsAt?: string;

  /** Whether the reserve price has been met (auction listings only) */
  reserveMet?: boolean;

  /** Lifecycle status of the listing in the create-and-publish flow */
  listingStatus?: ListingStatus;

  /** Type of carbon credit being listed */
  creditType?: CreditType;

  /** Verification method used to certify the credits */
  verificationMethod?: VerificationMethod;

  /** Identifier of the verified project the credits originate from */
  projectId?: string;

  /** Identifier of the listing on the Stellar network (once published) */
  stellarListingId?: string;

  /** Auction details (auction listings only) */
  auction?: {
    /** Current highest bid per ton in USD (null if no bids) */
    currentHighestBid: number | null;

    /** Number of bids placed */
    bidCount: number;

    /** ISO 8601 date string when the auction ends */
    endsAt: string;

    /** Whether the reserve price has been met */
    reserveMet: boolean;
  };
}

/**
 * API response structure for marketplace listings endpoint
 */
export interface MarketplaceListResponse {
  /** Array of marketplace listings */
  listings: MarketplaceListing[];

  /** Pagination metadata */
  pagination: {
    /** Current page number (1-indexed) */
    currentPage: number;

    /** Total number of pages */
    totalPages: number;

    /** Total number of listings across all pages */
    totalListings: number;

    /** Number of listings per page */
    listingsPerPage: number;
  };

  /** Array of all available project types */
  projectTypes: ProjectType[];

  /** Array of available locations */
  locations: string[];

  /** Available funding statuses */
  fundingStatuses: FundingStatus[];
}

/**
 * Props for MarketplaceGrid component
 */
export interface MarketplaceGridProps {
  /** Array of marketplace listings to display */
  listings: MarketplaceListing[];

  /** Current user's ID to identify own listings */
  currentUserId?: string | null;
}

/**
 * Props for ListingCard component
 */
export interface ListingCardProps {
  /** Marketplace listing data to display */
  listing: MarketplaceListing;

  /** Whether this listing belongs to the current user */
  isOwnListing?: boolean;
}

/**
 * Props for MarketplaceFilters component
 */
export interface MarketplaceFiltersProps {
  /** Array of available project types */
  projectTypes: ProjectType[];

  /** Array of available locations */
  locations: string[];

  /** Array of available funding statuses */
  fundingStatuses: FundingStatus[];

  /** Currently selected project type (null means "All") */
  selectedType: ProjectType | null;

  /** Currently selected location (null means "All") */
  selectedLocation: string | null;

  /** Currently selected funding status (null means "All") */
  selectedFundingStatus: FundingStatus | null;

  /** Current sort option */
  sortBy: SortOption;

  /** Current search query */
  searchQuery: string;

  /** Number of active filters */
  activeFilterCount: number;

  /** Callback when project type filter changes */
  onTypeChange: (type: ProjectType | null) => void;

  /** Callback when location filter changes */
  onLocationChange: (location: string | null) => void;

  /** Callback when funding status filter changes */
  onFundingStatusChange: (status: FundingStatus | null) => void;

  /** Callback when sort option changes */
  onSortChange: (sort: SortOption) => void;

  /** Callback when search query changes */
  onSearchChange: (query: string) => void;

  /** Callback to clear all filters */
  onClearAllFilters: () => void;
}

export interface PriceHistoryPoint {
  date: string;
  price: number;
}

/**
 * Protocol fee rate applied to marketplace purchases (1%).
 */
export const PROTOCOL_FEE_RATE = 0.01;

/**
 * Request payload for purchasing carbon credits from a marketplace listing.
 */
export interface MarketplacePurchaseRequest {
  /** Identifier of the listing being purchased */
  listingId: string;

  /** Buyer's Stellar public key */
  buyerAddress: string;

  /** Quantity of credits to purchase (in tons CO₂) */
  quantity: number;

  /** Optional Stellar transaction hash if the buyer already signed */
  transactionHash?: string;
}

/**
 * Breakdown of the settlement amounts for a marketplace purchase.
 */
export interface MarketplaceFeeBreakdown {
  /** Gross purchase amount in USD */
  grossAmount: number;

  /** Protocol fee rate applied (e.g. 0.01 for 1%) */
  feeRate: number;

  /** 1% protocol fee routed on-chain to the treasury contract (USD) */
  protocolFee: number;

  /** Net proceeds transferred to the seller (USD) */
  netProceeds: number;

  /** Price per ton in USD used for the settlement */
  pricePerTon: number;

  /** Quantity of credits purchased (in tons CO₂) */
  quantity: number;
}

/**
 * Updated inventory state for a listing after a purchase.
 */
export interface MarketplaceInventoryUpdate {
  /** Identifier of the listing */
  listingId: string;

  /** Quantity of credits remaining after the purchase (in tons CO₂) */
  remainingQuantity: number;

  /** Quantity of credits purchased (in tons CO₂) */
  purchasedQuantity: number;

  /** Whether the listing is still active after the purchase */
  isActive: boolean;

  /** Updated funding status for the listing */
  fundingStatus: FundingStatus;
}

/**
 * Receipt data returned after a confirmed marketplace purchase.
 */
export interface MarketplacePurchaseReceipt {
  /** Unique identifier for the purchase */
  purchaseId: string;

  /** Identifier of the listing purchased from */
  listingId: string;

  /** Buyer's Stellar public key */
  buyerAddress: string;

  /** Seller's Stellar public key */
  sellerAddress: string;

  /** Confirmed Stellar transaction hash */
  transactionHash: string;

  /** Settlement fee breakdown (1% protocol fee + net proceeds) */
  feeBreakdown: MarketplaceFeeBreakdown;

  /** Updated inventory for the listing */
  inventory: MarketplaceInventoryUpdate;

  /** ISO 8601 date string when the purchase was confirmed */
  confirmedAt: string;
}

/**
 * API response structure for a marketplace purchase.
 */
export interface MarketplacePurchaseResponse {
  /** Whether the purchase succeeded */
  success: boolean;

  /** Receipt data for the confirmed purchase */
  receipt: MarketplacePurchaseReceipt;

  /** Optional error message when the purchase failed */
  error?: string;
}

/**
 * A fractionalized impact certificate plot available for micro-sponsorship.
 *
 * Mirrors the on-chain state of `contracts/impact-certificate-fractionalization`
 * and `contracts/carbon-fractionalization`: a single underlying NFT certificate
 * is split into a fixed number of equal shares that retail donors can buy.
 */
export interface FractionalPlot {
  /** Unique identifier for the fractional plot */
  id: string;

  /** Identifier of the underlying impact certificate / NFT */
  certificateId: string;

  /** On-chain plot identifier (Soroban contract storage key) */
  onChainPlotId: string;

  /** Display name of the underlying restoration project */
  projectName: string;

  /** Project type/category */
  projectType: ProjectType;

  /** Verification standard of the underlying certificate */
  verificationStatus: VerificationStatus;

  /** Project location */
  location: string;

  /** Vintage year of the underlying certificate */
  vintageYear: number;

  /** Total number of shares the certificate is split into */
  totalShares: number;

  /** Number of shares still available for purchase */
  availableShares: number;

  /** Number of shares already sold */
  soldShares: number;

  /** Price of a single share in USD (retail range $5–$25) */
  pricePerShare: number;

  /** Minimum number of shares a benefactor may purchase in one order */
  minSharesPerPurchase: number;

  /** Maximum number of shares a benefactor may purchase in one order */
  maxSharesPerPurchase: number;

  /** Total CO₂ offset (in tons) represented by the full certificate */
  totalCo2Offset: number;

  /** CO₂ offset (in tons) represented by a single share */
  co2OffsetPerShare: number;

  /** Whether the plot is still open for micro-sponsorship */
  isActive: boolean;

  /** ISO 8601 date string when the plot was fractionalized */
  createdAt: string;

  /** ISO 8601 date string when the plot closes (optional) */
  closesAt?: string;
}

/**
 * A single fractional share holding owned by a benefactor.
 */
export interface FractionalHolding {
  /** Unique identifier for the holding record */
  id: string;

  /** Identifier of the fractional plot the shares belong to */
  plotId: string;

  /** Identifier of the underlying impact certificate */
  certificateId: string;

  /** Display name of the underlying restoration project */
  projectName: string;

  /** Project type/category */
  projectType: ProjectType;

  /** Number of shares owned by the benefactor */
  sharesOwned: number;

  /** Total shares issued for the plot (used for proportional calculations) */
  totalShares: number;

  /** Price paid per share in USD */
  pricePerShare: number;

  /** Total amount paid in USD for the holding */
  totalPaid: number;

  /** Proportional CO₂ offset (in tons) attributable to the owned shares */
  co2Offset: number;

  /** Benefactor's Stellar public key that owns the shares */
  ownerPublicKey: string;

  /** ISO 8601 date string of the most recent purchase */
  acquiredAt: string;

  /** Whether the holding can be recombined into a full certificate */
  canRecombine: boolean;
}

/**
 * Request payload for purchasing fractional shares via Stellar wallet.
 */
export interface FractionalPurchaseRequest {
  /** Identifier of the fractional plot to purchase from */
  plotId: string;

  /** Number of shares to purchase */
  shares: number;

  /** Benefactor's Stellar public key */
  buyerPublicKey: string;

  /** Optional memo attached to the Stellar transaction */
  memo?: string;
}

/**
 * Aggregated portfolio view of a benefactor's fractional holdings.
 */
export interface FractionalPortfolioSummary {
  /** Benefactor's Stellar public key */
  ownerPublicKey: string;

  /** All fractional holdings owned by the benefactor */
  holdings: FractionalHolding[];

  /** Total number of fractional shares owned across all plots */
  totalSharesOwned: number;

  /** Total amount spent in USD across all holdings */
  totalInvested: number;

  /** Total proportional CO₂ offset (in tons) across all holdings */
  totalCo2Offset: number;

  /** Number of distinct plots the benefactor holds shares in */
  plotCount: number;

  /** Number of plots where the benefactor holds every share (redeemable) */
  redeemablePlotCount: number;

  /** ISO 8601 date string of the most recent portfolio update */
  updatedAt: string;
}

/**
 * Request payload for recombining all fractions of a plot to redeem the
 * underlying NFT certificate.
 */
export interface RecombinationRequest {
  /** Identifier of the fractional plot to recombine */
  plotId: string;

  /** Identifier of the underlying impact certificate to redeem */
  certificateId: string;

  /** Holder's Stellar public key redeeming the certificate */
  holderPublicKey: string;

  /** Optional memo attached to the Stellar transaction */
  memo?: string;
}

/**
 * Result of a recombination / redemption operation.
 */
export interface RecombinationResult {
  /** Identifier of the recombined plot */
  plotId: string;

  /** Identifier of the redeemed underlying certificate */
  certificateId: string;

  /** Holder's Stellar public key that received the certificate */
  holderPublicKey: string;

  /** Whether the recombination succeeded */
  success: boolean;

  /** Stellar transaction hash of the recombination */
  transactionHash?: string;

  /** ISO 8601 date string when the recombination completed */
  completedAt: string;
}
