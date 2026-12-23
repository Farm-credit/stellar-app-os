import { useState, useCallback } from 'react';
import {
  validateCreditOwnership,
  checkExistingListings,
  validateVerifiedProject,
} from '@/lib/stellar/listing';
import { useWalletContext } from '@/contexts/WalletContext';
import type { Credit, ListingFormData } from '@/lib/types/listing';

export interface CreateListingFormValues {
  /** Selected carbon credit type (e.g. 'reforestation', 'renewable_energy') */
  creditType: string;
  /** Quantity of credits to list, in tons */
  quantity: number;
  /** Price per ton of credits */
  pricePerTon: number;
  /** Verification method used by the project (e.g. 'verra', 'gold_standard') */
  verificationMethod: string;
  /** Identifier of the verified project the credits originate from */
  projectId: string;
  /** Human-readable name of the verified project */
  projectName: string;
}

export type CreateListingValidationErrors = Partial<
  Record<keyof CreateListingFormValues, string>
>;

export interface CreateListingValidationResult {
  valid: boolean;
  errors: CreateListingValidationErrors;
}

export interface AuctionBidValidationData {
  /** Amount the bidder is offering (in the auction's pricing unit) */
  bidAmount: number;
  /** Quantity of credits the bidder wants to purchase */
  quantity: number;
  /** Current highest bid on the auction, or null if no bids yet */
  currentHighestBid: number | null;
  /** Minimum increment required above the current highest bid */
  minimumIncrement: number;
  /** Auction start time (ISO string or Date) */
  startTime: string | Date;
  /** Auction end time (ISO string or Date) */
  endTime: string | Date;
  /** Public key of the seller who created the auction */
  sellerPublicKey: string;
  /** Quantity of credits still available in the auction */
  availableQuantity: number;
  /** Optional explicit status of the auction */
  status?: 'active' | 'ended' | 'cancelled' | 'pending';
}

export function useListingValidation(selectedCredit: Credit | null) {
  const [validationError, setValidationError] = useState<string | null>(null);
  const { wallet } = useWalletContext();

  const validateListing = useCallback(
    async (data: ListingFormData): Promise<boolean> => {
      setValidationError(null);

      if (!selectedCredit || !wallet?.publicKey) {
        setValidationError('Invalid credit or wallet not connected');
        return false;
      }

      try {
        // Check ownership
        const hasOwnership = await validateCreditOwnership(
          wallet.publicKey,
          selectedCredit.id,
          data.quantity
        );

        if (!hasOwnership) {
          setValidationError('Insufficient credit balance');
          return false;
        }

        // Check for existing listings
        const hasExistingListing = await checkExistingListings(wallet.publicKey, selectedCredit.id);

        if (hasExistingListing) {
          setValidationError('You already have an active listing for this credit');
          return false;
        }

        return true;
      } catch {
        setValidationError('Validation failed. Please try again.');
        return false;
      }
    },
    [selectedCredit, wallet?.publicKey]
  );

  const validateAuctionBid = useCallback(
    (data: AuctionBidValidationData): boolean => {
      setValidationError(null);

      if (!wallet?.publicKey) {
        setValidationError('Wallet not connected');
        return false;
      }

      const now = Date.now();
      const start = new Date(data.startTime).getTime();
      const end = new Date(data.endTime).getTime();

      if (Number.isNaN(start) || Number.isNaN(end)) {
        setValidationError('Invalid auction timing');
        return false;
      }

      // Auction must be active and not expired
      if (data.status && data.status !== 'active') {
        setValidationError(
          data.status === 'cancelled'
            ? 'This auction has been cancelled'
            : data.status === 'ended'
              ? 'This auction has already ended'
              : 'This auction is not active yet'
        );
        return false;
      }

      if (now < start) {
        setValidationError('This auction has not started yet');
        return false;
      }

      if (now >= end) {
        setValidationError('This auction has expired');
        return false;
      }

      // Bidder cannot be the seller
      if (data.sellerPublicKey === wallet.publicKey) {
        setValidationError('You cannot bid on your own auction');
        return false;
      }

      // Quantity must be positive and not exceed available
      if (!Number.isFinite(data.quantity) || data.quantity <= 0) {
        setValidationError('Bid quantity must be greater than zero');
        return false;
      }

      if (data.quantity > data.availableQuantity) {
        setValidationError(
          `Bid quantity exceeds available credits (${data.availableQuantity} available)`
        );
        return false;
      }

      // Bid amount must be positive
      if (!Number.isFinite(data.bidAmount) || data.bidAmount <= 0) {
        setValidationError('Bid amount must be greater than zero');
        return false;
      }

      // Bid must exceed current highest bid plus minimum increment
      if (data.currentHighestBid !== null) {
        const minimumRequired = data.currentHighestBid + data.minimumIncrement;
        if (data.bidAmount < minimumRequired) {
          setValidationError(
            `Bid must be at least ${minimumRequired} (current highest bid ${data.currentHighestBid} + minimum increment ${data.minimumIncrement})`
          );
          return false;
        }
      }

      return true;
    },
    [wallet?.publicKey]
  );

  const validateCreateListing = useCallback(
    (data: CreateListingFormValues): CreateListingValidationResult => {
      const errors: CreateListingValidationErrors = {};

      if (!data.creditType || !data.creditType.trim()) {
        errors.creditType = 'Please select a credit type';
      }

      if (
        typeof data.quantity !== 'number' ||
        !Number.isFinite(data.quantity) ||
        data.quantity <= 0
      ) {
        errors.quantity = 'Quantity must be a positive number';
      }

      if (
        typeof data.pricePerTon !== 'number' ||
        !Number.isFinite(data.pricePerTon) ||
        data.pricePerTon <= 0
      ) {
        errors.pricePerTon = 'Price per ton must be a positive number';
      }

      if (!data.verificationMethod || !data.verificationMethod.trim()) {
        errors.verificationMethod = 'Please select a verification method';
      }

      if (!data.projectId || !data.projectId.trim()) {
        errors.projectId = 'Project ID is required';
      }

      if (!data.projectName || !data.projectName.trim()) {
        errors.projectName = 'Project name is required';
      }

      return { valid: Object.keys(errors).length === 0, errors };
    },
    []
  );

  const validateAndCheckProject = useCallback(
    async (data: CreateListingFormValues): Promise<boolean> => {
      setValidationError(null);

      const { valid, errors } = validateCreateListing(data);
      if (!valid) {
        setValidationError(Object.values(errors)[0] ?? 'Invalid listing details');
        return false;
      }

      try {
        const isVerified = await validateVerifiedProject(
          data.projectId,
          data.verificationMethod
        );

        if (!isVerified) {
          setValidationError(
            'The selected project is not verified under the chosen verification method'
          );
          return false;
        }

        return true;
      } catch {
        setValidationError('Unable to verify project. Please try again.');
        return false;
      }
    },
    [validateCreateListing]
  );

  return {
    validateListing,
    validateAuctionBid,
    validateCreateListing,
    validateAndCheckProject,
    validationError,
  };
}
