'use client';

import { use, useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/atoms/Button';
import { Badge } from '@/components/atoms/Badge';
import { Text } from '@/components/atoms/Text';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/molecules/Card';
import { getMarketplaceListing, type MarketplaceListing } from '@/lib/api/marketplace';
import { findCreditTrace } from '@/lib/marketplace/supplyChainTrace';
import { useWalletContext } from '@/contexts/WalletContext';
import {
  calculateMarketplaceFeeSplit,
  purchaseMarketplaceListing,
} from '@/lib/stellar/transaction';
import {
  ArrowLeft,
  User,
  MapPin,
  Calendar,
  Shield,
  Package,
  MessageCircle,
  Route,
  CheckCircle2,
  AlertCircle,
  Loader2,
  X,
} from 'lucide-react';

/**
 * Formats a number as USD currency
 */
function formatPrice(price: number): string {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(price);
}

/**
 * Formats a date string to readable format
 */
function formatDate(dateString: string): string {
  const date = new Date(dateString);
  return date.toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

interface MarketplaceDetailPageProps {
  params: Promise<{ id: string }>;
}

/** Mirrors PROTOCOL_FEE_BPS in contracts/carbon-marketplace/src/lib.rs. */
const PROTOCOL_FEE_BPS = 100;

type CheckoutStatus = 'idle' | 'signing' | 'submitting' | 'confirming' | 'confirmed' | 'error';

interface PurchaseReceipt {
  txHash: string;
  quantity: number;
  totalPrice: number;
  protocolFee: number;
  sellerProceeds: number;
  remainingQuantity: number;
}

/**
 * Marketplace listing detail page
 *
 * Displays full details of a single marketplace listing including:
 * - Project information
 * - Seller details
 * - Pricing breakdown
 * - Verification status
 * - Purchase action
 *
 * Requirements: Issue #23 - Marketplace Listings
 */
export default function MarketplaceDetailPage({ params }: MarketplaceDetailPageProps) {
  const router = useRouter();
  const { id } = use(params);
  const { wallet, connect, signTransaction } = useWalletContext();
  const address = wallet?.publicKey;
  const isConnected = !!wallet?.isConnected;

  const [listing, setListing] = useState<MarketplaceListing | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [checkoutStatus, setCheckoutStatus] = useState<CheckoutStatus>('idle');
  const [checkoutError, setCheckoutError] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<PurchaseReceipt | null>(null);

  const loadListing = useCallback(async () => {
    setIsLoading(true);
    setLoadError(null);
    try {
      const result = await getMarketplaceListing(id);
      setListing(result);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Failed to load listing');
    } finally {
      setIsLoading(false);
    }
  }, [id]);

  useEffect(() => {
    void loadListing();
  }, [loadListing]);

  useEffect(() => {
    if (!process.env.NEXT_PUBLIC_CARBON_MARKETPLACE_TREASURY) {
      console.warn(
        `[marketplace] Community Maintenance Treasury is not configured for this client. ` +
          `Secondary trades deduct ${PROTOCOL_FEE_BPS / 100}% of the post-royalty payment; ` +
          `fees stay accrued in the marketplace until set_treasury(...) is called.`
      );
    }
  }, []);

  const handlePurchase = async () => {
    if (
      !listing ||
      checkoutStatus === 'signing' ||
      checkoutStatus === 'submitting' ||
      checkoutStatus === 'confirming'
    ) {
      return;
    }

    setCheckoutError(null);

    if (!isConnected || !address) {
      try {
        await connect('freighter', 'testnet');
      } catch (err) {
        setCheckoutError(
          err instanceof Error ? err.message : 'Unable to connect your Stellar wallet.'
        );
        setCheckoutStatus('error');
        return;
      }
      return;
    }

    if (listing.quantity <= 0) {
      setCheckoutError('This listing is sold out.');
      setCheckoutStatus('error');
      return;
    }

    try {
      setCheckoutStatus('signing');
      const result = await purchaseMarketplaceListing({
        listingId: listing.id,
        buyer: address,
        quantity: listing.quantity,
        pricePerTon: listing.pricePerTon,
        network: wallet?.network ?? 'testnet',
        signTransaction,
        onStatusChange: (status) => {
          if (status === 'signing') setCheckoutStatus('signing');
          else if (status === 'submitting') setCheckoutStatus('submitting');
          else if (status === 'confirming') setCheckoutStatus('confirming');
          else if (status === 'confirmed') setCheckoutStatus('confirmed');
        },
      });

      setCheckoutStatus('submitting');
      setReceipt({
        txHash: result.txHash,
        quantity: result.quantity,
        totalPrice: result.totalPrice,
        protocolFee: result.protocolFee,
        sellerProceeds: result.sellerProceeds,
        remainingQuantity: result.remainingQuantity,
      });
      setListing((previous) =>
        previous
          ? {
              ...previous,
              quantity: result.remainingQuantity,
              totalPrice: result.remainingQuantity * previous.pricePerTon,
              isActive: result.remainingQuantity > 0 && previous.isActive,
            }
          : previous
      );
      setCheckoutStatus('confirmed');
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Purchase failed';
      if (/cancel|reject|denied/i.test(message)) {
        setCheckoutError('Transaction was cancelled in your wallet.');
      } else {
        setCheckoutError(message);
      }
      setCheckoutStatus('error');
    }
  };

  if (isLoading) {
    return (
      <main className="container mx-auto px-4 py-8 max-w-4xl">
        <div className="flex items-center justify-center py-12 gap-3">
          <Loader2 className="h-5 w-5 animate-spin text-stellar-blue" />
          <Text variant="muted" as="p">
            Loading listing…
          </Text>
        </div>
      </main>
    );
  }

  if (loadError) {
    return (
      <main className="container mx-auto px-4 py-8 max-w-4xl">
        <div className="text-center py-12">
          <Text variant="h2" as="h1" className="mb-4">
            Unable to Load Listing
          </Text>
          <Text variant="muted" as="p" className="mb-6">
            {loadError}
          </Text>
          <Button onClick={() => void loadListing()} stellar="primary">
            Retry
          </Button>
        </div>
      </main>
    );
  }

  if (!listing) {
    return (
      <main className="container mx-auto px-4 py-8 max-w-4xl">
        <div className="text-center py-12">
          <Text variant="h2" as="h1" className="mb-4">
            Listing Not Found
          </Text>
          <Text variant="muted" as="p" className="mb-6">
            The marketplace listing you&apos;re looking for doesn&apos;t exist or has been removed.
          </Text>
          <Button onClick={() => router.push('/marketplace')} stellar="primary">
            <ArrowLeft className="mr-2 h-4 w-4" />
            Back to Marketplace
          </Button>
        </div>
      </main>
    );
  }

  const isBusy =
    checkoutStatus === 'signing' ||
    checkoutStatus === 'submitting' ||
    checkoutStatus === 'confirming';
  const isSoldOut = listing.quantity <= 0 || listing.isActive === false;
  const feePreview =
    listing.totalPrice > 0
      ? calculateMarketplaceFeeSplit(listing.totalPrice)
      : { gross: 0, protocolFee: 0, sellerProceeds: 0 };

  return (
    <main className="container mx-auto px-4 py-8 max-w-4xl">
      {/* Back button */}
      <div className="mb-6">
        <Button onClick={() => router.push('/marketplace')} variant="ghost" className="pl-0">
          <ArrowLeft className="mr-2 h-4 w-4" />
          Back to Marketplace
        </Button>
      </div>

      {/* Header */}
      <header className="mb-8">
        <div className="flex items-start justify-between gap-4 mb-4">
          <div className="flex-1">
            <Text variant="h2" as="h1" className="mb-2">
              {listing.projectName}
            </Text>
            <div className="flex items-center gap-2 flex-wrap">
              <Badge variant="outline">{listing.projectType}</Badge>
              <Badge variant="success">{listing.verificationStatus}</Badge>
            </div>
          </div>
          {findCreditTrace(listing.id) && (
            <Button
              variant="outline"
              onClick={() => router.push(`/marketplace/trace/${listing.id}`)}
            >
              <Route className="mr-2 h-4 w-4" />
              Trace credit origin
            </Button>
          )}
        </div>
      </header>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Main content */}
        <div className="lg:col-span-2 space-y-6">
          {/* Seller information */}
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <User className="h-5 w-5 text-stellar-blue" />
                Seller Information
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex items-center gap-3">
                <div className="w-12 h-12 rounded-full bg-stellar-blue/10 flex items-center justify-center">
                  <Text variant="h4" as="span" className="font-semibold text-stellar-blue">
                    {listing.sellerName.charAt(0).toUpperCase()}
                  </Text>
                </div>
                <div>
                  <Text variant="body" as="p" className="font-semibold">
                    {listing.sellerName}
                  </Text>
                  <Text variant="muted" as="p" className="text-sm">
                    Seller ID: {listing.sellerId}
                  </Text>
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Project details */}
          <Card>
            <CardHeader>
              <CardTitle>Project Details</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="flex items-start gap-3">
                  <MapPin className="h-5 w-5 text-muted-foreground mt-0.5" />
                  <div>
                    <Text variant="small" as="p" className="text-muted-foreground mb-1">
                      Location
                    </Text>
                    <Text variant="body" as="p">
                      {listing.location}
                    </Text>
                  </div>
                </div>

                <div className="flex items-start gap-3">
                  <Calendar className="h-5 w-5 text-muted-foreground mt-0.5" />
                  <div>
                    <Text variant="small" as="p" className="text-muted-foreground mb-1">
                      Vintage Year
                    </Text>
                    <Text variant="body" as="p">
                      {listing.vintageYear}
                    </Text>
                  </div>
                </div>

                <div className="flex items-start gap-3">
                  <Shield className="h-5 w-5 text-muted-foreground mt-0.5" />
                  <div>
                    <Text variant="small" as="p" className="text-muted-foreground mb-1">
                      Verification
                    </Text>
                    <Text variant="body" as="p">
                      {listing.verificationStatus}
                    </Text>
                  </div>
                </div>

                <div className="flex items-start gap-3">
                  <Package className="h-5 w-5 text-muted-foreground mt-0.5" />
                  <div>
                    <Text variant="small" as="p" className="text-muted-foreground mb-1">
                      Available Quantity
                    </Text>
                    <Text variant="body" as="p">
                      {listing.quantity.toFixed(2)} tons CO₂
                    </Text>
                  </div>
                </div>
              </div>

              <div className="pt-4 border-t border-border">
                <Text variant="small" as="p" className="text-muted-foreground mb-1">
                  Listed On
                </Text>
                <Text variant="body" as="p">
                  {formatDate(listing.listedAt)}
                </Text>
              </div>
            </CardContent>
          </Card>
        </div>

        {/* Sidebar - Pricing and purchase */}
        <div className="lg:col-span-1">
          <Card className="sticky top-4">
            <CardHeader>
              <CardTitle>Pricing</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <Text variant="small" as="span" className="text-muted-foreground">
                    Price per ton
                  </Text>
                  <Text variant="body" as="span" className="font-semibold">
                    {formatPrice(listing.pricePerTon)}
                  </Text>
                </div>

                <div className="flex items-center justify-between">
                  <Text variant="small" as="span" className="text-muted-foreground">
                    Quantity
                  </Text>
                  <Text variant="body" as="span" className="font-semibold">
                    {listing.quantity.toFixed(2)} tons
                  </Text>
                </div>

                <div className="pt-3 border-t border-border">
                  <div className="flex items-center justify-between mb-2">
                    <Text variant="h4" as="span" className="font-semibold">
                      Total Price
                    </Text>
                    <Text variant="h3" as="span" className="font-bold text-stellar-blue">
                      {formatPrice(listing.totalPrice)}
                    </Text>
                  </div>
                  <Text variant="muted" as="p" className="text-xs">
                    {listing.quantity.toFixed(2)} tons × {formatPrice(listing.pricePerTon)} per ton
                  </Text>
                </div>

                <div className="pt-3 border-t border-border space-y-2">
                  <div className="flex items-center justify-between">
                    <Text variant="small" as="span" className="text-muted-foreground">
                      Protocol fee ({PROTOCOL_FEE_BPS / 100}%)
                    </Text>
                    <Text variant="body" as="span">
                      {formatPrice(feePreview.protocolFee)}
                    </Text>
                  </div>
                  <div className="flex items-center justify-between">
                    <Text variant="small" as="span" className="text-muted-foreground">
                      Seller proceeds
                    </Text>
                    <Text variant="body" as="span">
                      {formatPrice(feePreview.sellerProceeds)}
                    </Text>
                  </div>
                </div>
              </div>

              <div
                role="status"
                aria-live="polite"
                className="rounded-xl border border-stellar-green/30 bg-stellar-green/5 px-3 py-2 text-xs text-muted-foreground"
              >
                Secondary trades include a {PROTOCOL_FEE_BPS / 100}% protocol fee deducted from the
                payment and routed on-chain to the Community Maintenance Treasury. The seller
                receives the remaining net proceeds.
              </div>

              {checkoutError && (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-xl border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive"
                >
                  <AlertCircle className="h-4 w-4 mt-0.5 shrink-0" />
                  <span>{checkoutError}</span>
                </div>
              )}

              <Button
                onClick={() => void handlePurchase()}
                stellar="primary"
                width="full"
                size="lg"
                className="mt-6"
                disabled={isBusy || isSoldOut}
                aria-busy={isBusy}
                aria-label={
                  isSoldOut
                    ? `${listing.projectName} is sold out`
                    : isBusy
                      ? `Processing purchase for ${listing.projectName}`
                      : isConnected
                        ? `Purchase ${listing.quantity} tons of carbon credits for ${formatPrice(listing.totalPrice)}`
                        : `Connect wallet to purchase ${listing.projectName}`
                }
              >
                {isBusy ? (
                  <>
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    {checkoutStatus === 'signing'
                      ? 'Awaiting wallet signature…'
                      : checkoutStatus === 'confirming'
                        ? 'Confirming on-chain…'
                        : 'Submitting…'}
                  </>
                ) : isSoldOut ? (
                  'Sold Out'
                ) : isConnected ? (
                  'Purchase Credits'
                ) : (
                  'Connect Wallet to Purchase'
                )}
              </Button>

              <Button
                onClick={() => {
                  window.location.href = `mailto:${listing.sellerId}@example.com?subject=Custom Deal Inquiry: ${listing.projectName}`;
                }}
                variant="outline"
                width="full"
                size="lg"
                className="mt-3"
                aria-label={`Contact seller ${listing.sellerName} for a custom deal`}
              >
                <MessageCircle className="mr-2 h-4 w-4" />
                Contact Seller
              </Button>

              <Text variant="muted" as="p" className="text-xs text-center mt-4">
                Secure transaction via Stellar blockchain
              </Text>
            </CardContent>
          </Card>
        </div>
      </div>

      {receipt && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="purchase-receipt-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
        >
          <Card className="w-full max-w-md">
            <CardHeader>
              <div className="flex items-center justify-between">
                <CardTitle id="purchase-receipt-title" className="flex items-center gap-2">
                  <CheckCircle2 className="h-5 w-5 text-stellar-green" />
                  Purchase Confirmed
                </CardTitle>
                <button
                  type="button"
                  onClick={() => setReceipt(null)}
                  aria-label="Close receipt"
                  className="rounded-md p-1 hover:bg-muted"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="flex items-center justify-between">
                <Text variant="small" as="span" className="text-muted-foreground">
                  Quantity
                </Text>
                <Text variant="body" as="span" className="font-semibold">
                  {receipt.quantity.toFixed(2)} tons CO₂
                </Text>
              </div>
              <div className="flex items-center justify-between">
                <Text variant="small" as="span" className="text-muted-foreground">
                  Total paid
                </Text>
                <Text variant="body" as="span" className="font-semibold">
                  {formatPrice(receipt.totalPrice)}
                </Text>
              </div>
              <div className="flex items-center justify-between">
                <Text variant="small" as="span" className="text-muted-foreground">
                  Protocol fee ({PROTOCOL_FEE_BPS / 100}%)
                </Text>
                <Text variant="body" as="span">
                  {formatPrice(receipt.protocolFee)}
                </Text>
              </div>
              <div className="flex items-center justify-between">
                <Text variant="small" as="span" className="text-muted-foreground">
                  Seller proceeds
                </Text>
                <Text variant="body" as="span">
                  {formatPrice(receipt.sellerProceeds)}
                </Text>
              </div>
              <div className="flex items-center justify-between">
                <Text variant="small" as="span" className="text-muted-foreground">
                  Remaining inventory
                </Text>
                <Text variant="body" as="span" className="font-semibold">
                  {receipt.remainingQuantity.toFixed(2)} tons CO₂
                </Text>
              </div>
              <div className="pt-3 border-t border-border">
                <Text variant="small" as="p" className="text-muted-foreground mb-1">
                  Stellar transaction hash
                </Text>
                <Text variant="body" as="p" className="font-mono text-xs break-all">
                  {receipt.txHash}
                </Text>
              </div>
              <Button
                onClick={() => setReceipt(null)}
                stellar="primary"
                width="full"
                className="mt-2"
              >
                Done
              </Button>
            </CardContent>
          </Card>
        </div>
      )}
    </main>
  );
}
