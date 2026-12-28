export interface Credit {
  id: string;
  type: string;
  amount: number;
  issuer: string;
  vintage: string;
  metadata: {
    projectName: string;
    location: string;
    methodology: string;
    verificationStandard: string;
  };
}

export type CreditType =
  | 'reforestation'
  | 'renewable-energy'
  | 'mangrove-restoration'
  | 'sustainable-agriculture'
  | 'other';

export type VerificationMethod =
  | 'verra'
  | 'gold-standard'
  | 'climate-action-reserve'
  | 'plan-vivo'
  | 'pending';

export type ListingStatus = 'draft' | 'pending' | 'published' | 'failed';

export interface CreateListingInput {
  creditType: CreditType;
  quantity: number;
  pricePerTon: number;
  verificationMethod: VerificationMethod;
  projectId: string;
  projectName: string;
  vintageYear: string;
  location: string;
  metadata?: Record<string, unknown>;
}

export interface ListingFormData {
  creditId: string;
  pricePerCredit: number;
  quantity: number;
  creditType?: CreditType;
  pricePerTon?: number;
  verificationMethod?: VerificationMethod;
  projectId?: string;
}

export interface ListingPreviewData extends ListingFormData {
  credit: Credit;
  totalValue: number;
  platformFee: number;
  netAmount: number;
}

export interface ListingResult {
  hash: string;
  listingId: string;
  offerData: {
    offerId: string;
    selling: string;
    buying: string;
    amount: string;
    price: string;
  };
}

export interface PublishedListing {
  id: string;
  listingId: string;
  status: ListingStatus;
  creditType: CreditType;
  quantity: number;
  pricePerTon: number;
  verificationMethod: VerificationMethod;
  projectId: string;
  projectName: string;
  vintageYear: string;
  location: string;
  metadata?: Record<string, unknown>;
  hash?: string;
  createdAt: Date;
  updatedAt: Date;
}

export type ListingStep = 'form' | 'preview' | 'signing' | 'success';

export interface MarketPriceData {
  current: number;
  high24h: number;
  low24h: number;
  volume24h: number;
  lastUpdated: Date;
}