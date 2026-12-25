import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { fetchUserCredits } from '@/lib/stellar/listing';
import type { Credit } from '@/lib/types/listing';

export type CertificationProvider = 'verra' | 'gold-standard' | 'none';

export interface CertificationMetadata {
  provider: CertificationProvider;
  verificationStatus: 'verified' | 'pending' | 'expired' | 'unverified';
  renewalDueDate: string | null;
  projectId: string | null;
  eligibleForAuction: boolean;
  needsRenewalDocumentation: boolean;
}

export interface CertifiedCredit extends Credit {
  certification: CertificationMetadata;
}

const RENEWAL_WINDOW_DAYS = 30;

function deriveCertification(credit: Credit): CertificationMetadata {
  const raw = (credit as unknown as { certification?: Partial<CertificationMetadata> })
    .certification;

  const provider: CertificationProvider =
    raw?.provider === 'verra' || raw?.provider === 'gold-standard'
      ? raw.provider
      : 'none';

  const verificationStatus =
    raw?.verificationStatus === 'verified' ||
    raw?.verificationStatus === 'pending' ||
    raw?.verificationStatus === 'expired'
      ? raw.verificationStatus
      : 'unverified';

  const renewalDueDate = raw?.renewalDueDate ?? null;
  const projectId = raw?.projectId ?? null;

  const needsRenewalDocumentation =
    provider !== 'none' &&
    (verificationStatus === 'expired' ||
      (renewalDueDate !== null && isWithinRenewalWindow(renewalDueDate)));

  const eligibleForAuction =
    provider !== 'none' &&
    verificationStatus === 'verified' &&
    !needsRenewalDocumentation;

  return {
    provider,
    verificationStatus,
    renewalDueDate,
    projectId,
    eligibleForAuction,
    needsRenewalDocumentation,
  };
}

function isWithinRenewalWindow(dueDate: string): boolean {
  const due = new Date(dueDate).getTime();
  if (Number.isNaN(due)) return false;
  const now = Date.now();
  const windowMs = RENEWAL_WINDOW_DAYS * 24 * 60 * 60 * 1000;
  return due - now <= windowMs;
}

export interface ClaimableCredit extends CertifiedCredit {
  /** Amount of this credit that is unlocked and available to claim right now. */
  claimableAmount: number;
}

export interface ClaimableBalanceSummary {
  /** Total unlocked CARBON credits available for withdrawal. */
  totalClaimable: number;
  /** Per-credit breakdown of unlocked amounts. */
  credits: ClaimableCredit[];
}

export interface ClaimCreditsParams {
  publicKey: string;
  /** Optional subset of credit ids to claim; defaults to all unlocked credits. */
  creditIds?: string[];
  /** Wallet signer used to authorize the withdrawal transaction. */
  signTransaction: (xdr: string) => Promise<string>;
}

export interface ClaimCreditsResult {
  transactionHash: string;
  claimedAmount: number;
}

type CreditWithClaimState = Credit & {
  unlocked?: boolean;
  claimable?: boolean;
  claimableAmount?: number;
  unlockedAmount?: number;
  status?: string;
};

function deriveClaimableAmount(credit: Credit): number {
  const raw = credit as unknown as CreditWithClaimState;

  const explicit =
    typeof raw.claimableAmount === 'number'
      ? raw.claimableAmount
      : typeof raw.unlockedAmount === 'number'
        ? raw.unlockedAmount
        : null;

  if (explicit !== null) {
    return explicit > 0 ? explicit : 0;
  }

  const isUnlocked =
    raw.unlocked === true ||
    raw.claimable === true ||
    raw.status === 'unlocked' ||
    raw.status === 'claimable';

  if (!isUnlocked) return 0;

  const amount = typeof credit.amount === 'number' ? credit.amount : 0;
  return amount > 0 ? amount : 0;
}

/**
 * Derives the unlocked (claimable) CARBON credit balance from a list of credits.
 */
export function deriveClaimableBalance(credits: Credit[]): ClaimableBalanceSummary {
  const claimableCredits: ClaimableCredit[] = credits
    .map((credit) => ({
      ...credit,
      certification: deriveCertification(credit),
      claimableAmount: deriveClaimableAmount(credit),
    }))
    .filter((credit) => credit.claimableAmount > 0);

  const totalClaimable = claimableCredits.reduce(
    (sum, credit) => sum + credit.claimableAmount,
    0,
  );

  return { totalClaimable, credits: claimableCredits };
}

export function useUserCredits(publicKey: string | null) {
  return useQuery({
    queryKey: ['user-credits', publicKey],
    queryFn: async (): Promise<CertifiedCredit[]> => {
      if (!publicKey) return [];
      const credits = await fetchUserCredits(publicKey);
      return credits.map((credit) => ({
        ...credit,
        certification: deriveCertification(credit),
      }));
    },
    enabled: !!publicKey,
    staleTime: 30000,
    retry: 2,
  });
}

/**
 * Exposes the unlocked (claimable) CARBON credit balance for a user.
 */
export function useClaimableCredits(publicKey: string | null) {
  const query = useUserCredits(publicKey);

  const summary: ClaimableBalanceSummary = deriveClaimableBalance(query.data ?? []);

  return {
    ...query,
    claimableCredits: summary.credits,
    totalClaimable: summary.totalClaimable,
  };
}

/**
 * Submits a withdrawal transaction for unlocked CARBON credits through the
 * wallet signer and invalidates the user credits query on success.
 */
export function useClaimCredits(publicKey: string | null) {
  const queryClient = useQueryClient();

  return useMutation<ClaimCreditsResult, Error, ClaimCreditsParams>({
    mutationFn: async ({ publicKey: signerKey, creditIds, signTransaction }) => {
      if (!signerKey) {
        throw new Error('A connected wallet is required to claim credits.');
      }

      const credits = await fetchUserCredits(signerKey);
      const { credits: claimable, totalClaimable } = deriveClaimableBalance(credits);

      const selected = creditIds
        ? claimable.filter((credit) => creditIds.includes(credit.id))
        : claimable;

      const claimedAmount = selected.reduce(
        (sum, credit) => sum + credit.claimableAmount,
        0,
      );

      if (claimedAmount <= 0) {
        throw new Error('No unlocked CARBON credits available to claim.');
      }

      const { buildClaimCreditsTransaction, submitSignedTransaction } = await import(
        '@/lib/stellar/claim'
      );

      const xdr = await buildClaimCreditsTransaction({
        publicKey: signerKey,
        creditIds: selected.map((credit) => credit.id),
        amount: claimedAmount,
      });

      const signedXdr = await signTransaction(xdr);
      const transactionHash = await submitSignedTransaction(signedXdr);

      return { transactionHash, claimedAmount };
    },
    onSuccess: (result) => {
      console.info(
        `[useClaimCredits] Claimed ${result.claimedAmount} CARBON credits (tx: ${result.transactionHash}).`,
      );
      queryClient.invalidateQueries({ queryKey: ['user-credits', publicKey] });
    },
    onError: (error) => {
      console.warn('[useClaimCredits] Failed to claim CARBON credits:', error);
    },
  });
}