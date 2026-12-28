'use client';

import { Text } from '@/components/atoms/Text';
import { Button } from '@/components/ui/button';
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from '@/components/ui/card';
import type { CreditSelectionState } from '@/lib/types/carbon';
import type { PaymentMintingProps, TransactionStatus } from '@/lib/types/payment';
import type { WalletConnection } from '@/lib/types/wallet';

// Re-export surface types from the canonical source so adjacent files
// can still import them from `@/components/organisms/PaymentMintingStep`.
export type { PaymentMintingProps, TransactionStatus };

/** Protocol fee rate applied to the marketplace purchase total (1%). */
export const PROTOCOL_FEE_RATE = 0.01;

export interface PaymentMintingPreviewProps {
  error?: string | null;
  status?: TransactionStatus | 'confirmed';
  hasInsufficientBalance?: boolean;
  selection?: CreditSelectionState | null;
  wallet?: WalletConnection | null;
  selectedProject?: { name: string; pricePerTon: number } | null;
  handleSignTransaction?: () => void;
  canProceed?: boolean;
  isProcessing?: boolean;
  setError?: (error: string | null) => void;
  setStatus?: (status: TransactionStatus) => void;
  transactionHash?: string | null;
}

/**
 * Review-and-confirm step in the carbon credit purchase wizard.
 *
 * Displays the full fee breakdown (total, 1% protocol fee routed to the
 * treasury contract, and seller proceeds), the confirmed Stellar transaction
 * hash on success, and actionable error states.
 */
export function PaymentMintingStep({
  error,
  status,
  hasInsufficientBalance,
  selection,
  wallet,
  selectedProject,
  handleSignTransaction,
  canProceed,
  isProcessing,
  setError,
  setStatus,
  transactionHash,
}: PaymentMintingPreviewProps) {
  const subtotal = Number(selection?.calculatedPrice ?? 0);
  const protocolFee = subtotal * PROTOCOL_FEE_RATE;
  const sellerProceeds = Math.max(0, subtotal - protocolFee);
  const total = subtotal;
  const usdcBalance = parseFloat(wallet?.balance?.usdc || '0');
  const isConfirmed = status === 'success' || status === 'confirmed';
  const hasConfirmedHash =
    isConfirmed && typeof transactionHash === 'string' && transactionHash.length > 0;

  return (
    <div className="space-y-6">
      <div>
        <Text variant="h3" as="h2" className="mb-2">
          Review &amp; Confirm Payment
        </Text>
        <Text variant="muted" as="p">
          Review your transaction details before signing.
        </Text>
      </div>

      {error && status === 'error' && (
        <div className="rounded-lg border border-destructive bg-destructive/10 p-4" role="alert">
          <Text variant="small" as="p" className="text-destructive font-semibold mb-1">
            Transaction Failed
          </Text>
          <Text variant="small" as="p" className="text-destructive">
            {error}
          </Text>
          <Button
            variant="outline"
            size="sm"
            className="mt-3"
            onClick={() => {
              setError?.(null);
              setStatus?.('idle');
            }}
          >
            Try Again
          </Button>
        </div>
      )}

      {hasInsufficientBalance && (
        <div
          className="rounded-lg border border-yellow-500 bg-yellow-50 dark:bg-yellow-900/20 p-4"
          role="alert"
        >
          <Text
            variant="small"
            as="p"
            className="text-yellow-800 dark:text-yellow-200 font-semibold mb-1"
          >
            Insufficient Balance
          </Text>
          <Text variant="small" as="p" className="text-yellow-700 dark:text-yellow-300">
            You need {total.toFixed(2)} USDC but only have {usdcBalance.toFixed(2)} USDC.
          </Text>
        </div>
      )}

      {selectedProject && (
        <Card>
          <CardHeader>
            <CardTitle>Transaction Preview</CardTitle>
            <CardDescription>Review the details before signing</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <Text variant="small" as="span" className="text-muted-foreground">
                  Project
                </Text>
                <Text variant="small" as="span" className="font-semibold">
                  {selectedProject.name}
                </Text>
              </div>
              <div className="flex items-center justify-between">
                <Text variant="small" as="span" className="text-muted-foreground">
                  Quantity
                </Text>
                <Text variant="small" as="span" className="font-semibold">
                  {Number(selection?.quantity ?? 0).toFixed(2)} tons CO₂
                </Text>
              </div>
              <div className="flex items-center justify-between">
                <Text variant="small" as="span" className="text-muted-foreground">
                  Price per Ton
                </Text>
                <Text variant="small" as="span" className="font-semibold">
                  ${selectedProject.pricePerTon.toFixed(2)}
                </Text>
              </div>
              <div className="flex items-center justify-between">
                <Text variant="small" as="span" className="text-muted-foreground">
                  Purchase Total
                </Text>
                <Text variant="small" as="span" className="font-semibold">
                  ${subtotal.toFixed(2)} USDC
                </Text>
              </div>
              <div className="flex items-center justify-between">
                <Text variant="small" as="span" className="text-muted-foreground">
                  Protocol Fee (1%)
                </Text>
                <Text variant="small" as="span" className="font-semibold">
                  ${protocolFee.toFixed(2)} USDC
                </Text>
              </div>
              <div className="flex items-center justify-between">
                <Text variant="small" as="span" className="text-muted-foreground">
                  Seller Proceeds
                </Text>
                <Text variant="small" as="span" className="font-semibold">
                  ${sellerProceeds.toFixed(2)} USDC
                </Text>
              </div>
              <div className="pt-3 border-t">
                <div className="flex items-center justify-between">
                  <Text variant="h4" as="span" className="font-semibold">
                    Total Amount
                  </Text>
                  <Text variant="h4" as="span" className="font-bold text-stellar-blue">
                    ${total.toFixed(2)} USDC
                  </Text>
                </div>
                <Text variant="muted" as="p" className="text-xs mt-1">
                  The 1% protocol fee is deducted from the total and routed on-chain to the treasury
                  contract; the remaining ${sellerProceeds.toFixed(2)} USDC is transferred to the
                  seller.
                </Text>
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      <div className="space-y-4">
        {status &&
          status !== 'idle' &&
          status !== 'error' &&
          status !== 'success' &&
          status !== 'confirmed' && (
            <div
              className="rounded-lg border border-stellar-blue/30 bg-stellar-blue/5 p-4"
              role="status"
              aria-live="polite"
            >
              <div className="flex items-center gap-3">
                <div className="flex-shrink-0">
                  <div className="h-5 w-5 border-2 border-stellar-blue border-t-transparent rounded-full animate-spin" />
                </div>
                <div>
                  <Text variant="small" as="p" className="font-semibold">
                    {status === 'preparing' && 'Preparing transaction...'}
                    {status === 'signing' && 'Please sign the transaction in your wallet'}
                    {status === 'submitting' && 'Submitting transaction...'}
                    {status === 'confirming' && 'Confirming on blockchain...'}
                  </Text>
                  <Text variant="muted" as="p" className="text-xs">
                    {status === 'signing' &&
                      'Check your wallet extension or popup to approve the transaction'}
                  </Text>
                </div>
              </div>
            </div>
          )}

        {hasConfirmedHash && (
          <div
            className="rounded-lg border border-green-500 bg-green-50 dark:bg-green-900/20 p-4"
            role="status"
            aria-live="polite"
          >
            <Text
              variant="small"
              as="p"
              className="text-green-800 dark:text-green-200 font-semibold mb-1"
            >
              Transaction Confirmed
            </Text>
            <Text variant="small" as="p" className="text-green-700 dark:text-green-300 break-all">
              {transactionHash}
            </Text>
          </div>
        )}

        <Button
          stellar="primary"
          size="lg"
          className="w-full"
          onClick={handleSignTransaction}
          disabled={!canProceed || isProcessing || status !== 'idle'}
          aria-label="Sign and submit transaction"
        >
          {isProcessing
            ? 'Processing...'
            : hasInsufficientBalance
              ? 'Insufficient Balance'
              : 'Sign & Submit Transaction'}
        </Button>
      </div>
    </div>
  );
}

export default PaymentMintingStep;
