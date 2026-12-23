'use client';

import { useEffect, useState } from 'react';
import { RecurringTreeCheckout } from '@/components/organisms/RecurringTree/RecurringTreeCheckout';
import type { Cadence } from '@/lib/recurring-tree/types';
import { useRouter } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';
import { Button } from '@/components/atoms/Button';
import { Text } from '@/components/atoms/Text';
import { ProgressStepper } from '@/components/molecules/ProgressStepper/ProgressStepper';
import { PaymentMethodToggle } from '@/components/molecules/PaymentMethodToggle/PaymentMethodToggle';
import { OrderSummary } from '@/components/molecules/OrderSummary/OrderSummary';
import { StripePaymentForm } from '@/components/molecules/StripePaymentForm/StripePaymentForm';
import { StellarPaymentSection } from '@/components/molecules/StellarPaymentSection/StellarPaymentSection';
import { AnonymousPaymentSection } from '@/components/molecules/AnonymousPaymentSection/AnonymousPaymentSection';
import { useDonationPayment } from '@/hooks/useDonationPayment';
import { useDonationContext } from '@/contexts/DonationContext';
import { useWalletContext } from '@/contexts/WalletContext';
import { IMPACT_DATA } from '@/lib/api/impactData';
import { TREE_SPECIES } from '@/lib/constants/species';
import { CurrencySelector } from '@/components/molecules/CurrencySelector';

const steps = [
  { id: 'amount', label: 'AMOUNT', path: '/donate', status: 'completed' as const },
  { id: 'info', label: 'YOUR INFO', path: '/donate/info', status: 'completed' as const },
  { id: 'payment', label: 'PAYMENT', path: '/donate/payment', status: 'current' as const },
  { id: 'success', label: 'SUCCESS', path: '/donate/confirmation', status: 'upcoming' as const },
];

export function PaymentStep() {
  const router = useRouter();
  const { connect: connectWallet } = useWalletContext();
  const { setAsset, state, setIsMonthly } = useDonationContext();
  const {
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
  } = useDonationPayment();

  // Check if this is an anonymous donation
  const isAnonymous = donationState.donorInfo.anonymous;
  const [plan, setPlan] = useState<Cadence | 'once'>(donationState.isMonthly ? 'month' : 'once');
  const recurringAllowed = !isAnonymous && !state.gift.isGift;

  // Guard: redirect if Step 2 was not completed
  useEffect(() => {
    if (!donationState.donorInfo.privacyAccepted) {
      router.replace('/donate/info');
    }
  }, [donationState.donorInfo.privacyAccepted, router]);

  // Don't render if guard will redirect
  if (!donationState.donorInfo.privacyAccepted) {
    return null;
  }

  const handleConnectWallet = async () => {
    try {
      await connectWallet('freighter', 'testnet');
    } catch (error) {
      console.error('Failed to connect wallet:', error);
    }
  };

  return (
    <div className="w-full max-w-7xl mx-auto px-4 py-8">
      {/* Progress Stepper */}
      <div className="mb-12">
        <ProgressStepper steps={steps} />
      </div>

      {/* Header */}
      <div className="text-center mb-8">
        <Text variant="h1" className="text-3xl sm:text-4xl font-bold mb-3">
          Complete your donation
        </Text>
        <Text variant="muted" className="text-base sm:text-lg max-w-md mx-auto">
          Choose your preferred payment method to finalize your gift.
        </Text>
        <div className="mt-4 flex items-center justify-center gap-2 text-sm text-muted-foreground">
          <span>Display prices in</span>
          <CurrencySelector />
        </div>
      </div>

      {/* Two-column layout */}
      <div className="grid grid-cols-1 lg:grid-cols-[1fr_380px] gap-8">
        {/* Left Column — Payment Form */}
        <div className="space-y-6">
          {recurringAllowed && (
            <fieldset className="space-y-2 rounded-xl border p-4" disabled={isProcessing}>
              <legend className="px-1 font-semibold">Sponsorship frequency</legend>
              {(['once', 'month', 'year'] as const).map((frequency) => (
                <label key={frequency} className="flex items-center gap-2">
                  <input
                    type="radio"
                    name="sponsorship-frequency"
                    checked={plan === frequency}
                    onChange={() => {
                      setPlan(frequency);
                      setIsMonthly(frequency === 'month');
                    }}
                  />
                  {frequency === 'once' ? 'One-time' : frequency === 'month' ? 'Monthly — one tree each month' : 'Annual — one tree each year'}
                </label>
              ))}
            </fieldset>
          )}
          {plan !== 'once' ? (
            recurringAllowed ? (
              <RecurringTreeCheckout cadence={plan} />
            ) : (
              <div role="alert" className="rounded-xl border p-4">
                <p>Recurring plans require a non-anonymous, non-gift sponsorship and wallet verification.</p>
                <button type="button" className="underline" onClick={() => { setPlan('once'); setIsMonthly(false); }}>Switch to one-time payment</button>
              </div>
            )
          ) : isAnonymous ? (
            <div className="rounded-2xl border-2 border-purple-500 bg-purple-50 dark:bg-purple-950/20 p-6 sm:p-8 shadow-sm">
              <AnonymousPaymentSection
                amount={donationState.amount}
                wallet={wallet}
                onConnectWallet={handleConnectWallet}
                disabled={isProcessing}
              />
            </div>
          ) : (
            <>
              {/* Payment Method Toggle */}
              <PaymentMethodToggle
                selected={paymentState.method}
                onChange={setMethod}
                disabled={isProcessing}
              />

              {/* Payment Form Area */}
              <div className="rounded-2xl border border-border bg-card p-6 sm:p-8 shadow-sm">
                {paymentState.method === 'card' ? (
                  <StripePaymentForm
                    amount={donationState.amount}
                    isMonthly={false}
                    donorEmail={donationState.donorInfo.email}
                    donorName={donationState.donorInfo.name}
                    idempotencyKey={paymentState.idempotencyKey}
                    onProcessing={onStripeProcessing}
                    onSuccess={onStripeSuccess}
                    onError={onStripeError}
                    disabled={isProcessing}
                  />
                ) : (
                  <StellarPaymentSection
                    amount={donationState.amount}
                    wallet={wallet}
                    status={paymentState.status}
                    error={paymentState.error}
                    asset={donationState.asset}
                    onAssetChange={setAsset}
                    onPay={processStellarPayment}
                    onResetError={resetError}
                    disabled={isProcessing}
                  />
                )}
              </div>
            </>
          )}

          {/* Back Button */}
          <Button
            type="button"
            variant="outline"
            size="lg"
            onClick={() => router.push('/donate/info')}
            disabled={isProcessing}
            aria-label="Go back to donor information"
          >
            <ArrowLeft className="mr-2 h-4 w-4" aria-hidden="true" />
            Back
          </Button>
        </div>

        {/* Right Column — Order Summary */}
        <div className="lg:sticky lg:top-8 h-fit">
          {plan !== 'once' ? (
            <section className="rounded-xl border p-5">
              <h2 className="font-bold">Subscription summary</h2>
              <p>One tree per {plan === 'month' ? 'month' : 'year'}.</p>
              <p>USD billing through Stripe. Confirm the configured price before paying.</p>
            </section>
          ) : (
          <OrderSummary
            amount={donationState.amount}
            isMonthly={donationState.isMonthly}
            paymentMethod={paymentState.method}
            treeCount={donationState.treeCount}
            species={TREE_SPECIES.find((species) => species.slug === state.speciesSlug)?.name}
            region={IMPACT_DATA.regions.find((region) => region.id === state.regionId)?.name}
            preferredLocation={
              state.locationPreference.preferredRegion
                ? state.locationPreference.preferredCountry
                  ? `${state.locationPreference.preferredCountry} (${state.locationPreference.preferredRegion})`
                  : state.locationPreference.preferredRegion
                : state.locationPreference.preferredCountry || undefined
            }
          />
          )}
        </div>
      </div>
    </div>
  );
}
