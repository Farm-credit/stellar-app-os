/**
 * Shared public types for farmer multi-currency payment processing — Issue #1276
 *
 * Re-exports the core domain types from the payment engine so callers
 * import from one canonical location rather than the internal service file.
 */

export type {
  CryptoAsset,
  FiatCurrency,
  PayoutCurrency,
  PayoutChannel,
  PayoutStatus,
  PaymentAppProvider,
  BankTransferRail,
  CryptoWalletDetails,
  BankTransferDetails,
  PaymentAppDetails,
  PayoutDestination,
  PayoutQuoteRequest,
  PayoutQuote,
  InitiatePayoutRequest,
  FarmerPayoutRecord,
  PayoutStatusHistoryEntry,
} from '@/lib/farmers/paymentProcessing';

export {
  BASE_EXCHANGE_RATES,
  CHANNEL_FEES_BPS,
  getSupportedPaymentChannels,
  calculatePayoutQuote,
  processFarmerPayout,
  getFarmerPayoutById,
  listFarmerPayouts,
  getFarmerPayoutTracker,
  updateFarmerPayoutStatus,
  retryFarmerPayout,
  escalateFarmerPayout,
  getPayoutSupportActions,
} from '@/lib/farmers/paymentProcessing';

export type {
  OffRampTracker,
  OffRampTrackerStatus,
  OffRampStep,
  OffRampAction,
} from '@/lib/stellar/offramp-tracker';
