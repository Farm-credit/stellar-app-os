'use client';

import { useCallback, useState } from 'react';
import { Button } from '@/components/atoms/Button';
import { Text } from '@/components/atoms/Text';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/molecules/Card';
import type {
  FeeBreakdown,
  PaymentMintingProps,
  TransactionReceipt,
  TransactionStatus,
} from '@/lib/types/payment';
import type { NetworkType } from '@/lib/types/wallet';

const PROTOCOL_FEE_RATE = 0.01;
const CONFIRMATION_POLL_INTERVAL_MS = 1500;
const CONFIRMATION_MAX_ATTEMPTS = 40;
const DEFAULT_NETWORK_PASSPHRASE = 'Test SDF Network ; September 2015';
const PUBLIC_NETWORK_PASSPHRASE = 'Public Global Stellar Network ; September 2015';

type SignerFn = (transactionXdr: string, networkPassphrase: string) => Promise<string>;

interface FeeBreakdownLike {
  subtotal?: number;
  protocolFee?: number;
  protocolFeeRate?: number;
  sellerProceeds?: number;
  totalAmount?: number;
  paymentAsset?: string;
  treasuryAddress?: string;
  sellerAddress?: string;
}

interface MarketplacePurchaseResponse {
  transactionXdr: string;
  networkPassphrase?: string;
  idempotencyKey?: string;
  network?: NetworkType;
  listingId?: string;
  projectId?: string;
  projectName?: string;
  quantity?: number;
  pricePerTon?: number;
  grossAmount?: number | string;
  totalAmount?: number | string;
  feeAmount?: string;
  netAmount?: string;
  protocolFee?: number;
  sellerProceeds?: number;
  protocolFeeAmount?: string;
  sellerProceedsAmount?: string;
  remainingQuantity?: number;
  treasuryAddress?: string;
  sellerAddress?: string;
  feeBreakdown?: FeeBreakdownLike;
}

interface SubmitTransactionResponse {
  hash?: string;
  transactionHash?: string;
  status?:
    | 'pending'
    | 'confirmed'
    | 'failed'
    | 'idle'
    | 'preparing'
    | 'signing'
    | 'submitting'
    | 'confirming'
    | 'success'
    | 'error';
  error?: string;
  ledger?: number;
  confirmedAt?: string;
  listingId?: string;
  projectId?: string;
  projectName?: string;
  quantity?: number;
  pricePerTon?: number;
  grossAmount?: number | string;
  totalAmount?: number | string;
  protocolFee?: number;
  sellerProceeds?: number;
  feeAmount?: string;
  netAmount?: string;
  protocolFeeAmount?: string;
  sellerProceedsAmount?: string;
  remainingQuantity?: number;
  treasuryAddress?: string;
  sellerAddress?: string;
  feeBreakdown?: FeeBreakdownLike;
  listing?: { quantity?: number } | null;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function createIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `mkt-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function toNumber(value: unknown, fallback: number): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

function readErrorBody(body: unknown, fallback: string): string {
  if (body && typeof body === 'object' && 'error' in body) {
    const error = (body as { error?: unknown }).error;
    if (typeof error === 'string' && error.trim()) return error;
  }
  return fallback;
}

function normalizeFeeBreakdown(
  source: FeeBreakdownLike | undefined,
  fallback: FeeBreakdown
): FeeBreakdown {
  if (!source) return fallback;
  return {
    subtotal: toNumber(source.subtotal, fallback.subtotal),
    protocolFee: toNumber(source.protocolFee, fallback.protocolFee),
    protocolFeeRate: toNumber(source.protocolFeeRate, fallback.protocolFeeRate),
    sellerProceeds: toNumber(source.sellerProceeds, fallback.sellerProceeds),
    totalAmount: toNumber(source.totalAmount, fallback.totalAmount),
    paymentAsset:
      typeof source.paymentAsset === 'string' && source.paymentAsset
        ? source.paymentAsset
        : fallback.paymentAsset,
    treasuryAddress:
      typeof source.treasuryAddress === 'string'
        ? source.treasuryAddress
        : fallback.treasuryAddress,
    sellerAddress:
      typeof source.sellerAddress === 'string' ? source.sellerAddress : fallback.sellerAddress,
  };
}

export function PaymentMintingStep({
  selection,
  wallet,
  listingId,
  feeBreakdown,
  network: networkProp,
  signer: signerProp,
  signTransaction: signTransactionProp,
  onComplete,
  onError,
}: PaymentMintingProps) {
  const [status, setStatus] = useState<TransactionStatus>('idle');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [transactionHash, setTransactionHash] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<TransactionReceipt | null>(null);
  const [settledFees, setSettledFees] = useState<FeeBreakdown | null>(null);

  const fail = useCallback(
    (message: string) => {
      setStatus('error');
      setErrorMessage(message);
      onError?.(message);
    },
    [onError]
  );

  const handleProcessPayment = useCallback(async () => {
    if (!wallet?.publicKey) {
      fail('Connect a Stellar wallet before processing payment.');
      return;
    }
    if (!selection.projectId && !listingId) {
      fail('Select a project before processing payment.');
      return;
    }
    if (!selection.quantity || selection.quantity <= 0) {
      fail('Select a valid quantity before processing payment.');
      return;
    }

    const legacySigner =
      wallet &&
      'signTransaction' in wallet &&
      typeof (wallet as { signTransaction?: unknown }).signTransaction === 'function'
        ? (wallet as unknown as { signTransaction: SignerFn }).signTransaction
        : undefined;
    const signer = signerProp ?? signTransactionProp ?? legacySigner;
    if (!signer) {
      fail('Connected wallet does not support transaction signing.');
      return;
    }

    setErrorMessage(null);
    setTransactionHash(null);
    setReceipt(null);
    setSettledFees(null);

    const network: NetworkType = networkProp ?? wallet.network ?? 'testnet';
    const idempotencyKey = createIdempotencyKey();

    try {
      // 1. Build the Soroban purchase transaction (1% protocol fee to treasury, net to seller).
      setStatus('preparing');
      const buildResponse = await fetch('/api/marketplace/purchase', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          listingId: listingId ?? undefined,
          projectId: selection.projectId ?? undefined,
          quantity: selection.quantity,
          buyerPublicKey: wallet.publicKey,
          network,
          idempotencyKey,
          totalAmount: selection.calculatedPrice.toFixed(7),
          protocolFeeRate: PROTOCOL_FEE_RATE,
        }),
      });

      const buildBody = (await buildResponse.json().catch(() => null)) as unknown;
      if (!buildResponse.ok) {
        throw new Error(readErrorBody(buildBody, 'Failed to build purchase transaction.'));
      }

      const purchase = (buildBody ?? {}) as MarketplacePurchaseResponse;
      if (!purchase.transactionXdr) {
        throw new Error('Purchase transaction was not returned by the server.');
      }

      const resolvedListingId = purchase.listingId ?? listingId ?? selection.projectId ?? undefined;
      const quoteGross = toNumber(
        purchase.grossAmount ?? purchase.totalAmount,
        selection.calculatedPrice
      );
      const quoteProtocolFee = toNumber(
        purchase.protocolFee,
        toNumber(purchase.protocolFeeAmount, quoteGross * PROTOCOL_FEE_RATE)
      );
      const quoteSellerProceeds = toNumber(
        purchase.sellerProceeds,
        toNumber(purchase.sellerProceedsAmount, Math.max(0, quoteGross - quoteProtocolFee))
      );
      const quoteFeeBreakdown = normalizeFeeBreakdown(purchase.feeBreakdown, {
        subtotal: quoteGross,
        protocolFee: quoteProtocolFee,
        protocolFeeRate: PROTOCOL_FEE_RATE,
        sellerProceeds: quoteSellerProceeds,
        totalAmount: quoteGross,
        paymentAsset: 'USDC',
        treasuryAddress: purchase.treasuryAddress ?? '',
        sellerAddress: purchase.sellerAddress ?? '',
      });
      setSettledFees(quoteFeeBreakdown);

      // 2. Request signature from the connected Stellar wallet.
      setStatus('signing');
      const networkPassphrase =
        purchase.networkPassphrase ??
        (network === 'mainnet' ? PUBLIC_NETWORK_PASSPHRASE : DEFAULT_NETWORK_PASSPHRASE);
      const signedXdr = await signer(purchase.transactionXdr, networkPassphrase);
      if (!signedXdr) {
        throw new Error('Wallet did not return a signed transaction.');
      }

      // 3. Submit the signed transaction to the network.
      setStatus('submitting');
      const submitResponse = await fetch('/api/marketplace/purchase/submit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          signedXdr,
          idempotencyKey,
          listingId: resolvedListingId,
          projectId: selection.projectId ?? undefined,
          quantity: selection.quantity,
          buyerPublicKey: wallet.publicKey,
          network,
          feeAmount: purchase.feeAmount,
          netAmount: purchase.netAmount,
          treasuryAddress: purchase.treasuryAddress,
          sellerAddress: purchase.sellerAddress,
        }),
      });

      const submitBody = (await submitResponse.json().catch(() => null)) as unknown;
      if (!submitResponse.ok) {
        throw new Error(readErrorBody(submitBody, 'Failed to submit purchase transaction.'));
      }

      let finalStatus = (submitBody ?? {}) as SubmitTransactionResponse;
      const submittedHash = finalStatus.hash ?? finalStatus.transactionHash ?? '';
      if (!submittedHash) {
        throw new Error('Transaction hash was not returned after submission.');
      }

      // 4. Poll for confirmation.
      setStatus('confirming');
      let confirmed = finalStatus.status === 'confirmed';
      let lastError = finalStatus.error;

      for (let attempt = 0; !confirmed && attempt < CONFIRMATION_MAX_ATTEMPTS; attempt += 1) {
        if (finalStatus.status === 'failed') {
          throw new Error(lastError ?? 'Transaction failed on the network.');
        }
        await sleep(CONFIRMATION_POLL_INTERVAL_MS);
        const statusResponse = await fetch(
          `/api/marketplace/purchase/status?hash=${encodeURIComponent(submittedHash)}&network=${encodeURIComponent(network)}`
        );
        if (!statusResponse.ok) {
          continue;
        }
        const statusBody = (await statusResponse.json().catch(() => null)) as unknown;
        if (!statusBody || typeof statusBody !== 'object') continue;
        finalStatus = statusBody as SubmitTransactionResponse;
        if (finalStatus.status === 'confirmed') {
          confirmed = true;
        } else if (finalStatus.status === 'failed') {
          throw new Error(finalStatus.error ?? 'Transaction failed on the network.');
        } else {
          lastError = finalStatus.error ?? lastError;
        }
      }

      if (!confirmed) {
        throw new Error(lastError ?? 'Timed out waiting for transaction confirmation.');
      }

      const confirmedHash = finalStatus.hash ?? finalStatus.transactionHash ?? submittedHash;
      const finalQuantity = toNumber(finalStatus.quantity, selection.quantity);
      const finalGross = toNumber(finalStatus.grossAmount ?? finalStatus.totalAmount, quoteGross);
      const finalProtocolFee = toNumber(
        finalStatus.protocolFee,
        toNumber(finalStatus.protocolFeeAmount ?? finalStatus.feeAmount, quoteProtocolFee)
      );
      const finalSellerProceeds = toNumber(
        finalStatus.sellerProceeds,
        toNumber(finalStatus.sellerProceedsAmount ?? finalStatus.netAmount, quoteSellerProceeds)
      );
      const remainingInventory = toNumber(
        finalStatus.remainingQuantity ??
          finalStatus.listing?.quantity ??
          purchase.remainingQuantity,
        0
      );
      const finalFees = normalizeFeeBreakdown(finalStatus.feeBreakdown, {
        subtotal: finalGross,
        protocolFee: finalProtocolFee,
        protocolFeeRate: PROTOCOL_FEE_RATE,
        sellerProceeds: finalSellerProceeds,
        totalAmount: finalGross,
        paymentAsset: quoteFeeBreakdown.paymentAsset,
        treasuryAddress: finalStatus.treasuryAddress || quoteFeeBreakdown.treasuryAddress,
        sellerAddress: finalStatus.sellerAddress || quoteFeeBreakdown.sellerAddress,
      });
      const pricePerTon = toNumber(
        finalStatus.pricePerTon ?? purchase.pricePerTon,
        finalQuantity > 0 ? finalGross / finalQuantity : 0
      );
      const resolvedProjectName =
        finalStatus.projectName ??
        purchase.projectName ??
        selection.projectId ??
        'Marketplace listing';
      const resolvedId = finalStatus.listingId ?? resolvedListingId ?? selection.projectId ?? '';

      const completedReceipt: TransactionReceipt = {
        transactionHash: confirmedHash,
        ledger: finalStatus.ledger,
        confirmedAt: finalStatus.confirmedAt ?? new Date().toISOString(),
        network,
        buyerAddress: wallet.publicKey,
        projectName: resolvedProjectName,
        quantity: finalQuantity,
        pricePerTon,
        fees: finalFees,
        inventory: {
          listingId: resolvedId,
          quantityPurchased: finalQuantity,
          remainingInventory,
          previousInventory: remainingInventory + finalQuantity,
        },
        explorerUrl: `https://stellar.expert/explorer/${network === 'mainnet' ? 'public' : 'testnet'}/tx/${confirmedHash}`,
      };

      setSettledFees(finalFees);
      setReceipt(completedReceipt);
      setTransactionHash(confirmedHash);
      setStatus('success');
      onComplete?.(confirmedHash, completedReceipt);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Payment failed. Please try again.';
      if (/cancel|reject|denied/i.test(message)) {
        fail('Transaction was cancelled in your wallet.');
      } else {
        fail(message);
      }
    }
  }, [
    fail,
    listingId,
    networkProp,
    onComplete,
    selection,
    signTransactionProp,
    signerProp,
    wallet,
  ]);

  const isBusy = status !== 'idle' && status !== 'error' && status !== 'success';
  const buttonLabel =
    status === 'idle'
      ? 'Process Payment'
      : status === 'error'
        ? 'Retry Payment'
        : status === 'success'
          ? 'Payment Complete'
          : status;

  const previewGross = toNumber(feeBreakdown?.subtotal, selection.calculatedPrice);
  const previewFees = feeBreakdown ?? {
    subtotal: previewGross,
    protocolFee: previewGross * PROTOCOL_FEE_RATE,
    protocolFeeRate: PROTOCOL_FEE_RATE,
    sellerProceeds: previewGross * (1 - PROTOCOL_FEE_RATE),
    totalAmount: previewGross,
    paymentAsset: 'USDC',
    treasuryAddress: '',
    sellerAddress: '',
  };
  const displayedFees = settledFees ?? previewFees;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Payment &amp; Minting</CardTitle>
      </CardHeader>
      <CardContent>
        <div className="space-y-4">
          <Text variant="muted">
            Project ID: {selection.projectId || listingId || 'Not selected'}
            <br />
            Quantity: {selection.quantity} tons
            <br />
            Total: ${displayedFees.totalAmount.toFixed(2)}
            <br />
            Protocol fee (1%): ${displayedFees.protocolFee.toFixed(2)}
            <br />
            Seller proceeds: ${displayedFees.sellerProceeds.toFixed(2)}
          </Text>
          {wallet && (
            <Text variant="small" className="font-mono">
              Wallet: {wallet.publicKey.slice(0, 8)}...{wallet.publicKey.slice(-8)}
            </Text>
          )}
          {errorMessage && (
            <Text variant="small" className="text-red-600">
              {errorMessage}
            </Text>
          )}
          {transactionHash && (
            <div role="status" aria-live="polite" className="space-y-1">
              <Text variant="small" className="font-mono break-all">
                Transaction: {transactionHash}
              </Text>
              {receipt && (
                <>
                  <Text variant="small">
                    Protocol fee: ${receipt.fees.protocolFee.toFixed(2)} → treasury
                  </Text>
                  <Text variant="small">
                    Seller proceeds: ${receipt.fees.sellerProceeds.toFixed(2)}
                  </Text>
                  <Text variant="small">
                    Remaining inventory: {receipt.inventory.remainingInventory.toFixed(2)} tons
                  </Text>
                </>
              )}
            </div>
          )}
          <Button onClick={handleProcessPayment} disabled={isBusy || status === 'success'}>
            {buttonLabel}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

export { PaymentMintingStep as default };
