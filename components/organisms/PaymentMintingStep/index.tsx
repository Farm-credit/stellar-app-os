'use client';

import { useCallback, useState } from 'react';
import { Button } from '@/components/atoms/Button';
import { Text } from '@/components/atoms/Text';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/molecules/Card';
import type { PaymentMintingProps, TransactionStatus } from '@/lib/types/payment';

const PROTOCOL_FEE_RATE = 0.01;
const CONFIRMATION_POLL_INTERVAL_MS = 1500;
const CONFIRMATION_MAX_ATTEMPTS = 40;

interface MarketplacePurchaseResponse {
  transactionXdr: string;
  networkPassphrase?: string;
  feeAmount: string;
  netAmount: string;
  treasuryAddress: string;
  sellerAddress: string;
}

interface SubmitTransactionResponse {
  hash: string;
  status: 'pending' | 'confirmed' | 'failed';
  error?: string;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function PaymentMintingStep({
  selection,
  wallet,
  onComplete,
  onError,
}: PaymentMintingProps) {
  const [status, setStatus] = useState<TransactionStatus>('idle');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [transactionHash, setTransactionHash] = useState<string | null>(null);

  const fail = useCallback(
    (message: string) => {
      setStatus('error');
      setErrorMessage(message);
      onError?.(message);
    },
    [onError],
  );

  const handleProcessPayment = useCallback(async () => {
    if (!wallet?.publicKey) {
      fail('Connect a Stellar wallet before processing payment.');
      return;
    }
    if (!selection.projectId) {
      fail('Select a project before processing payment.');
      return;
    }
    if (!selection.quantity || selection.quantity <= 0) {
      fail('Select a valid quantity before processing payment.');
      return;
    }

    setErrorMessage(null);
    setTransactionHash(null);

    try {
      // 1. Build the purchase transaction (1% protocol fee to treasury, net to seller).
      setStatus('preparing');
      const feeAmount = selection.calculatedPrice * PROTOCOL_FEE_RATE;
      const netAmount = selection.calculatedPrice - feeAmount;

      const buildResponse = await fetch('/api/marketplace/purchase', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectId: selection.projectId,
          quantity: selection.quantity,
          buyerPublicKey: wallet.publicKey,
          totalAmount: selection.calculatedPrice.toFixed(7),
          protocolFeeRate: PROTOCOL_FEE_RATE,
        }),
      });

      if (!buildResponse.ok) {
        const body = await buildResponse.json().catch(() => null);
        throw new Error(body?.error ?? 'Failed to build purchase transaction.');
      }

      const purchase = (await buildResponse.json()) as MarketplacePurchaseResponse;
      if (!purchase?.transactionXdr) {
        throw new Error('Purchase transaction was not returned by the server.');
      }

      // 2. Request signature from the connected Stellar wallet.
      setStatus('signing');
      const signedXdr = await wallet.signTransaction(
        purchase.transactionXdr,
        purchase.networkPassphrase,
      );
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
          projectId: selection.projectId,
          quantity: selection.quantity,
          feeAmount: purchase.feeAmount ?? feeAmount.toFixed(7),
          netAmount: purchase.netAmount ?? netAmount.toFixed(7),
          treasuryAddress: purchase.treasuryAddress,
          sellerAddress: purchase.sellerAddress,
        }),
      });

      if (!submitResponse.ok) {
        const body = await submitResponse.json().catch(() => null);
        throw new Error(body?.error ?? 'Failed to submit purchase transaction.');
      }

      const submitted = (await submitResponse.json()) as SubmitTransactionResponse;
      if (!submitted?.hash) {
        throw new Error('Transaction hash was not returned after submission.');
      }

      // 4. Poll for confirmation.
      setStatus('confirming');
      let confirmed = submitted.status === 'confirmed';
      let lastError = submitted.error;

      for (
        let attempt = 0;
        !confirmed && attempt < CONFIRMATION_MAX_ATTEMPTS;
        attempt += 1
      ) {
        if (submitted.status === 'failed') {
          throw new Error(lastError ?? 'Transaction failed on the network.');
        }
        await sleep(CONFIRMATION_POLL_INTERVAL_MS);
        const statusResponse = await fetch(
          `/api/marketplace/purchase/status?hash=${encodeURIComponent(submitted.hash)}`,
        );
        if (!statusResponse.ok) {
          continue;
        }
        const statusBody = (await statusResponse.json()) as SubmitTransactionResponse;
        if (statusBody.status === 'confirmed') {
          confirmed = true;
        } else if (statusBody.status === 'failed') {
          throw new Error(statusBody.error ?? 'Transaction failed on the network.');
        } else {
          lastError = statusBody.error ?? lastError;
        }
      }

      if (!confirmed) {
        throw new Error('Timed out waiting for transaction confirmation.');
      }

      // 5. Success.
      setTransactionHash(submitted.hash);
      setStatus('success');
      onComplete?.(submitted.hash);
    } catch (error) {
      fail(error instanceof Error ? error.message : 'Payment failed. Please try again.');
    }
  }, [fail, onComplete, selection, wallet]);

  const isBusy = status !== 'idle' && status !== 'error' && status !== 'success';
  const buttonLabel =
    status === 'idle'
      ? 'Process Payment'
      : status === 'error'
        ? 'Retry Payment'
        : status === 'success'
          ? 'Payment Complete'
          : status;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Payment & Minting</CardTitle>
      </CardHeader>
      <CardContent>
        <div className="space-y-4">
          <Text variant="muted">
            Project ID: {selection.projectId || 'Not selected'}
            <br />
            Quantity: {selection.quantity} tons
            <br />
            Total: ${selection.calculatedPrice.toFixed(2)}
            <br />
            Protocol fee (1%): ${(selection.calculatedPrice * PROTOCOL_FEE_RATE).toFixed(2)}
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
            <Text variant="small" className="font-mono break-all">
              Transaction: {transactionHash}
            </Text>
          )}
          <Button
            onClick={handleProcessPayment}
            disabled={isBusy || status === 'success'}
          >
            {buttonLabel}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

export { PaymentMintingStep as default };
