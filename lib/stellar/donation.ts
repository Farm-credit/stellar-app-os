import type { WalletConnection } from '@/lib/types/wallet';
import type { TransactionStatus } from '@/lib/types/payment';
import type { BuildDonationTransactionResponse, DonationAsset } from '@/lib/types/donation-payment';
import { signTransactionWithFreighter, signTransactionWithAlbedo } from './signing';

export interface DonationPaymentResult {
  transactionHash: string;
  asset: DonationAsset;
  estimatedSourceAmount: string;
}

export type DonationStatusCallback = (_status: TransactionStatus) => void;

export async function processDonationPayment(
  amount: number,
  wallet: WalletConnection,
  idempotencyKey: string,
  onStatusChange?: DonationStatusCallback,
  treeCount = 1,
  asset: DonationAsset = 'USDC',
  regionId?: string,
  partnerSlug?: string
): Promise<DonationPaymentResult> {
  onStatusChange?.('preparing');

  const buildRes = await fetch('/api/transaction/build-donation', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      amount,
      treeCount,
      asset,
      walletPublicKey: wallet.publicKey,
      network: wallet.network,
      idempotencyKey,
      regionId,
      partnerSlug,
    }),
  });

  if (!buildRes.ok) {
    const err = (await buildRes.json()) as { error: string };
    throw new Error(err.error || 'Failed to build transaction');
  }

  const {
    transactionXdr,
    networkPassphrase,
    asset: builtAsset,
    estimatedSourceAmount,
  } = (await buildRes.json()) as BuildDonationTransactionResponse;

  onStatusChange?.('signing');

  let signedXdr: string;
  if (wallet.type === 'freighter') {
    signedXdr = await signTransactionWithFreighter(transactionXdr, networkPassphrase);
  } else if (wallet.type === 'albedo') {
    signedXdr = await signTransactionWithAlbedo(transactionXdr, wallet.network);
  } else {
    throw new Error('Unsupported wallet type for signing');
  }

  onStatusChange?.('submitting');

  const submitRes = await fetch('/api/transaction/submit', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      signedTransactionXdr: signedXdr,
      network: wallet.network,
    }),
  });

  if (!submitRes.ok) {
    const err = (await submitRes.json()) as { error: string };
    throw new Error(err.error || 'Failed to submit transaction');
  }

  const { transactionHash } = (await submitRes.json()) as { transactionHash: string };

  onStatusChange?.('confirming');

  return { transactionHash, asset: builtAsset, estimatedSourceAmount };
}
