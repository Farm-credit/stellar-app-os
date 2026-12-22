import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { createListing, publishListing } from '@/lib/stellar/listing';
import {
  createMarketplaceListing,
  publishMarketplaceListing,
  type MarketplaceListing,
} from '@/lib/api/marketplace';
import { useWalletContext } from '@/contexts/WalletContext';
import type { Credit, ListingResult } from '@/lib/types/listing';

export type CreditType =
  | 'reforestation'
  | 'renewable-energy'
  | 'soil-carbon'
  | 'methane-capture'
  | 'blue-carbon'
  | 'other';

export type VerificationMethod =
  | 'verra'
  | 'gold-standard'
  | 'plan-vivo'
  | 'acr'
  | 'car'
  | 'other';

export interface ListCreditParams {
  credit: Credit;
  pricePerCredit: number;
  quantity: number;
  creditType: CreditType;
  verificationMethod: VerificationMethod;
  projectId: string;
}

export interface ListCreditResult extends ListingResult {
  listing: MarketplaceListing;
  stellarListingId: string;
  txHash: string;
}

export type PublishStatus = 'idle' | 'pending' | 'success' | 'error';

export function useListCredit() {
  const queryClient = useQueryClient();
  const { wallet } = useWalletContext();

  const mutation = useMutation({
    mutationFn: async (params: ListCreditParams): Promise<ListCreditResult> => {
      if (!wallet?.publicKey) {
        throw new Error('Wallet not connected');
      }
      if (!params.creditType) {
        throw new Error('Credit type is required');
      }
      if (!params.verificationMethod) {
        throw new Error('Verification method is required');
      }
      if (!params.projectId) {
        throw new Error('Project ID is required');
      }
      if (!params.quantity || params.quantity <= 0) {
        throw new Error('Quantity must be greater than zero');
      }
      if (!params.pricePerCredit || params.pricePerCredit <= 0) {
        throw new Error('Price per ton must be greater than zero');
      }

      // 1. Persist a pending marketplace listing.
      const pendingListing = await createMarketplaceListing({
        seller: wallet.publicKey,
        creditId: params.credit.id,
        projectId: params.projectId,
        creditType: params.creditType,
        verificationMethod: params.verificationMethod,
        quantity: params.quantity,
        pricePerCredit: params.pricePerCredit,
      });

      // 2. Publish the listing on-chain.
      const result = await createListing(wallet, params);
      const published = await publishListing(wallet, {
        listingId: pendingListing.id,
        credit: params.credit,
        quantity: params.quantity,
        pricePerCredit: params.pricePerCredit,
      });

      // 3. Mark the marketplace listing as published with the on-chain reference.
      const listing = await publishMarketplaceListing(pendingListing.id, {
        stellarListingId: published.stellarListingId,
        txHash: published.txHash,
      });

      return {
        ...result,
        listing,
        stellarListingId: published.stellarListingId,
        txHash: published.txHash,
      };
    },
    onSuccess: () => {
      // Invalidate related queries
      queryClient.invalidateQueries({ queryKey: ['user-credits'] });
      queryClient.invalidateQueries({ queryKey: ['marketplace-listings'] });
    },
  });

  const publishStatus: PublishStatus = mutation.isPending
    ? 'pending'
    : mutation.isSuccess
      ? 'success'
      : mutation.isError
        ? 'error'
        : 'idle';

  return {
    ...mutation,
    publishStatus,
    publishError: mutation.error ?? null,
  };
}

// ---------------------------------------------------------------------------
// Auction types
// ---------------------------------------------------------------------------

export interface AuctionFilters {
  status?: 'open' | 'closed' | 'resolved' | 'cancelled';
  seller?: string;
  creditId?: string;
  search?: string;
}

export interface AuctionBid {
  id: string;
  auctionId: string;
  bidder: string;
  amount: number;
  pricePerCredit: number;
  createdAt: string;
}

export interface Auction {
  id: string;
  creditId: string;
  seller: string;
  quantity: number;
  reservePrice: number;
  highestBid?: AuctionBid | null;
  bids?: AuctionBid[];
  status: 'open' | 'closed' | 'resolved' | 'cancelled';
  endsAt: string;
  createdAt: string;
  winner?: string | null;
}

export interface CreateAuctionParams {
  credit: Credit;
  quantity: number;
  reservePrice: number;
  endsAt: string;
}

export interface PlaceBidParams {
  auctionId: string;
  amount: number;
  pricePerCredit: number;
}

export interface ResolveAuctionParams {
  auctionId: string;
}

// ---------------------------------------------------------------------------
// Auction API helpers
// ---------------------------------------------------------------------------

async function readErrorMessage(
  response: Response,
  fallback: string,
): Promise<string> {
  try {
    const body = await response.json();
    if (body && typeof body.error === 'string' && body.error) {
      return body.error;
    }
    if (body && typeof body.message === 'string' && body.message) {
      return body.message;
    }
  } catch {
    // Ignore non-JSON error bodies and fall back to the default message.
  }
  return fallback;
}

async function fetchAuctions(filters: AuctionFilters = {}): Promise<Auction[]> {
  const params = new URLSearchParams();
  if (filters.status) params.set('status', filters.status);
  if (filters.seller) params.set('seller', filters.seller);
  if (filters.creditId) params.set('creditId', filters.creditId);
  if (filters.search) params.set('search', filters.search);

  const query = params.toString();
  const response = await fetch(`/api/auctions${query ? `?${query}` : ''}`);
  if (!response.ok) {
    throw new Error(await readErrorMessage(response, 'Failed to fetch auctions'));
  }
  return response.json();
}

async function fetchAuction(id: string): Promise<Auction> {
  const response = await fetch(`/api/auctions/${encodeURIComponent(id)}`);
  if (!response.ok) {
    throw new Error(await readErrorMessage(response, 'Failed to fetch auction'));
  }
  return response.json();
}

async function createAuction(
  wallet: { publicKey: string },
  params: CreateAuctionParams,
): Promise<Auction> {
  const response = await fetch('/api/auctions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...params, seller: wallet.publicKey }),
  });
  if (!response.ok) {
    throw new Error(await readErrorMessage(response, 'Failed to create auction'));
  }
  return response.json();
}

async function placeBid(
  wallet: { publicKey: string },
  params: PlaceBidParams,
): Promise<AuctionBid> {
  const response = await fetch(
    `/api/auctions/${encodeURIComponent(params.auctionId)}/bids`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        bidder: wallet.publicKey,
        amount: params.amount,
        pricePerCredit: params.pricePerCredit,
      }),
    },
  );
  if (!response.ok) {
    throw new Error(await readErrorMessage(response, 'Failed to place bid'));
  }
  return response.json();
}

async function resolveAuction(
  wallet: { publicKey: string },
  params: ResolveAuctionParams,
): Promise<Auction> {
  const response = await fetch(
    `/api/auctions/${encodeURIComponent(params.auctionId)}/resolve`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ seller: wallet.publicKey }),
    },
  );
  if (!response.ok) {
    throw new Error(await readErrorMessage(response, 'Failed to resolve auction'));
  }
  return response.json();
}

// ---------------------------------------------------------------------------
// Auction hooks
// ---------------------------------------------------------------------------

export function useAuctions(filters: AuctionFilters = {}) {
  return useQuery({
    queryKey: ['auctions', filters],
    queryFn: () => fetchAuctions(filters),
    staleTime: 15_000,
  });
}

export function useAuction(id: string | undefined) {
  return useQuery({
    queryKey: ['auction', id],
    queryFn: () => fetchAuction(id as string),
    enabled: Boolean(id),
    staleTime: 15_000,
  });
}

export function useCreateAuction() {
  const queryClient = useQueryClient();
  const { wallet } = useWalletContext();

  return useMutation({
    mutationFn: async (params: CreateAuctionParams): Promise<Auction> => {
      if (!wallet?.publicKey) {
        throw new Error('Wallet not connected');
      }
      return createAuction(wallet, params);
    },
    onSuccess: (auction) => {
      queryClient.invalidateQueries({ queryKey: ['auctions'] });
      queryClient.invalidateQueries({ queryKey: ['auction', auction.id] });
      queryClient.invalidateQueries({ queryKey: ['user-credits'] });
      queryClient.invalidateQueries({ queryKey: ['marketplace-listings'] });
    },
  });
}

export function usePlaceBid() {
  const queryClient = useQueryClient();
  const { wallet } = useWalletContext();

  return useMutation({
    mutationFn: async (params: PlaceBidParams): Promise<AuctionBid> => {
      if (!wallet?.publicKey) {
        throw new Error('Wallet not connected');
      }
      if (!params.amount || params.amount <= 0) {
        throw new Error('Bid amount must be greater than zero');
      }
      if (!params.pricePerCredit || params.pricePerCredit <= 0) {
        throw new Error('Bid price per credit must be greater than zero');
      }
      return placeBid(wallet, params);
    },
    onSuccess: (_bid, params) => {
      queryClient.invalidateQueries({ queryKey: ['auctions'] });
      queryClient.invalidateQueries({ queryKey: ['auction', params.auctionId] });
      queryClient.invalidateQueries({ queryKey: ['marketplace-listings'] });
    },
  });
}

export function useResolveAuction() {
  const queryClient = useQueryClient();
  const { wallet } = useWalletContext();

  return useMutation({
    mutationFn: async (params: ResolveAuctionParams): Promise<Auction> => {
      if (!wallet?.publicKey) {
        throw new Error('Wallet not connected');
      }
      return resolveAuction(wallet, params);
    },
    onSuccess: (auction) => {
      queryClient.invalidateQueries({ queryKey: ['auctions'] });
      queryClient.invalidateQueries({ queryKey: ['auction', auction.id] });
      queryClient.invalidateQueries({ queryKey: ['user-credits'] });
      queryClient.invalidateQueries({ queryKey: ['marketplace-listings'] });
      queryClient.invalidateQueries({ queryKey: ['user-bids'] });
    },
  });
}