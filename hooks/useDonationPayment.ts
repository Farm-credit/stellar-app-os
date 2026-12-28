'use client';

import { useState, useCallback, useRef, useEffect } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useDonationContext } from '@/contexts/DonationContext';
import { useWalletContext } from '@/contexts/WalletContext';
import { showToast } from '@/lib/toast';
import { generateIdempotencyKey } from '@/lib/constants/donation';
import { processDonationPayment } from '@/lib/stellar/donation';
import type { TransactionStatus } from '@/lib/types/payment';
import type { DonationPaymentMethod, DonationPaymentState } from '@/lib/types/donation-payment';
import { useCurrency } from '@/contexts/CurrencyContext';

export function useDonationPayment() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { state: donationState } = useDonationContext();
  const { wallet } = useWalletContext();
  const { currentCurrency, xlmPerUsd, formatPrice } = useCurrency();
  const referralCode = searchParams.get('ref');

  const [paymentState, setPaymentState] = useState<DonationPaymentState>({
    method: 'card',
    status: 'idle',
    error: null,
    transactionId: null,
    idempotencyKey: generateIdempotencyKey(),
  });

  const isProcessingRef = useRef(false);

  // Prevent accidental page close during processing
  useEffect(() => {
    const activeStatuses: TransactionStatus[] = [
      'preparing',
      'signing',
      'submitting',
      'confirming',
    ];

    if (activeStatuses.includes(paymentState.status)) {
      const handler = (e: BeforeUnloadEvent) => {
        e.preventDefault();
      };
      window.addEventListener('beforeunload', handler);
      return () => window.removeEventListener('beforeunload', handler);
    }
  }, [paymentState.status]);

  const setMethod = useCallback((method: DonationPaymentMethod) => {
    setPaymentState((prev) => ({
      ...prev,
      method,
      error: null,
      status: 'idle',
    }));
  }, []);

  const resetError = useCallback(() => {
    setPaymentState((prev) => ({
      ...prev,
      error: null,
      status: 'idle',
      idempotencyKey: generateIdempotencyKey(),
    }));
  }, []);

  const submitLocationPreference = useCallback(
    (transactionRef: string, sponsorId?: string) => {
      const { preferredRegion, preferredCountry, preferenceNotes } =
        donationState.locationPreference;
      const requestedRegion = preferredRegion.trim() || preferredCountry.trim();
      const sponsorEmail = donationState.donorInfo.email.trim();
      if (!requestedRegion || !sponsorEmail) return;

      void fetch('/api/planting-location-requests', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        keepalive: true,
        body: JSON.stringify({
          sponsorId: sponsorId ?? null,
          sponsorName: donationState.donorInfo.name.trim(),
          sponsorEmail,
          transactionRef,
          treeCount: Math.max(1, donationState.treeCount),
          preferredRegion: requestedRegion,
          preferredCountry: preferredCountry.trim() || null,
          preferenceNotes: preferenceNotes.trim() || null,
        }),
      }).catch((err) => {
        console.error('[donate] Failed to submit planting location request:', err);
      });
    },
    [
      donationState.locationPreference,
      donationState.donorInfo.email,
      donationState.donorInfo.name,
      donationState.treeCount,
    ]
  );

  // Stellar payment flow — delegates to service
  const processStellarPayment = useCallback(async () => {
    if (isProcessingRef.current || !wallet) return;
    isProcessingRef.current = true;

    try {
      const result = await processDonationPayment(
        donationState.amount,
        wallet,
        paymentState.idempotencyKey,
        (status) => {
          setPaymentState((prev) => ({ ...prev, status, error: null }));
        },
        donationState.treeCount,
        donationState.asset
      );

      const totalAmount = donationState.amount * donationState.treeCount;
      const xlmEquivalent =
        result.asset === 'XLM'
          ? Number(result.estimatedSourceAmount)
          : xlmPerUsd
            ? totalAmount * xlmPerUsd
            : null;
      if (referralCode && wallet.publicKey) {
        void fetch('/api/referrals/attribute', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            planterId: referralCode,
            sponsorId: wallet.publicKey,
            transactionHash: result.transactionHash,
          }),
        });
      }
      submitLocationPreference(result.transactionHash, wallet.publicKey);
      setPaymentState((prev) => ({
        ...prev,
        status: 'success',
        transactionId: result.transactionHash,
      }));
      showToast('Payment successful!', 'success');
      router.push(
        `/donate/confirmation?txHash=${result.transactionHash}&method=stellar&amount=${totalAmount}&trees=${donationState.treeCount}&currency=${currentCurrency}&localAmount=${encodeURIComponent(formatPrice(totalAmount))}${xlmEquivalent ? `&xlmAmount=${xlmEquivalent}` : ''}`
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Payment failed';
      setPaymentState((prev) => ({
        ...prev,
        status: 'error',
        error: message,
      }));
      showToast(message, 'error');
    } finally {
      isProcessingRef.current = false;
    }
  }, [
    wallet,
    donationState.amount,
    donationState.treeCount,
    donationState.asset,
    paymentState.idempotencyKey,
    router,
    referralCode,
    currentCurrency,
    xlmPerUsd,
    formatPrice,
    submitLocationPreference,
  ]);

  // Stripe callbacks — coordinated with StripePaymentForm
  const onStripeProcessing = useCallback(() => {
    setPaymentState((prev) => ({ ...prev, status: 'submitting', error: null }));
  }, []);

  const onStripeSuccess = useCallback(
    (paymentIntentId: string) => {
      setPaymentState((prev) => ({
        ...prev,
        status: 'success',
        transactionId: paymentIntentId,
      }));
      showToast('Payment successful!', 'success');
      const totalAmount = donationState.amount * donationState.treeCount;
      const xlmEquivalent = xlmPerUsd ? totalAmount * xlmPerUsd : null;
      if (referralCode) {
        void fetch('/api/referrals/attribute', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            planterId: referralCode,
            sponsorId: paymentIntentId,
            transactionHash: paymentIntentId,
          }),
        });
      }
      submitLocationPreference(paymentIntentId);
      router.push(
        `/donate/confirmation?txId=${paymentIntentId}&method=card&amount=${totalAmount}&trees=${donationState.treeCount}&currency=${currentCurrency}&localAmount=${encodeURIComponent(formatPrice(totalAmount))}${xlmEquivalent ? `&xlmAmount=${xlmEquivalent}` : ''}`
      );
    },
    [
      router,
      donationState.amount,
      donationState.treeCount,
      referralCode,
      currentCurrency,
      xlmPerUsd,
      formatPrice,
      submitLocationPreference,
    ]
  );

  const onStripeError = useCallback((message: string) => {
    setPaymentState((prev) => ({
      ...prev,
      status: 'error',
      error: message,
      idempotencyKey: generateIdempotencyKey(),
    }));
    showToast(message, 'error');
  }, []);

  const isProcessing = ['preparing', 'signing', 'submitting', 'confirming'].includes(
    paymentState.status
  );

  return {
    paymentState,
    setMethod,
    resetError,
    processStellarPayment,
    onStripeProcessing,
    onStripeSuccess,
    onStripeError,
    isProcessing,
    donationState,
    wallet,
  };
}
