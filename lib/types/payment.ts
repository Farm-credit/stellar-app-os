import type { CreditSelectionState } from './carbon';
import type { WalletConnection } from './wallet';

export type TransactionStatus =
  'idle' | 'preparing' | 'signing' | 'submitting' | 'confirming' | 'success' | 'error';

export interface PaymentState {
  selection: CreditSelectionState;
  wallet: WalletConnection | null;
  status: TransactionStatus;
  transactionHash: string | null;
  error: string | null;
  idempotencyKey: string | null;
}

export interface TransactionPreview {
  projectName: string;
  quantity: number;
  pricePerTon: number;
  totalAmount: number;
  paymentAsset: string;
  recipientAddress: string;
}

export interface FeeBreakdown {
  /** Gross purchase amount before fees, in the payment asset. */
  subtotal: number;
  /** 1% protocol fee routed on-chain to the treasury contract. */
  protocolFee: number;
  /** Protocol fee rate as a fraction (e.g. 0.01 for 1%). */
  protocolFeeRate: number;
  /** Net seller proceeds after the protocol fee is deducted from the gross amount. */
  sellerProceeds: number;
  /**
   * Total amount debited from the buyer. The 1% protocol fee is deducted from
   * this gross amount on-chain, so `totalAmount` equals `subtotal`.
   */
  totalAmount: number;
  /** Asset in which the fee and proceeds are denominated. */
  paymentAsset: string;
  /** Treasury contract address receiving the protocol fee. */
  treasuryAddress: string;
  /** Seller address receiving net proceeds. */
  sellerAddress: string;
}

export interface ReceiptInventoryUpdate {
  /** Marketplace listing / inventory identifier. */
  listingId: string;
  /** Quantity purchased in this transaction. */
  quantityPurchased: number;
  /** Remaining available inventory after the purchase. */
  remainingInventory: number;
  /** Total inventory before the purchase. */
  previousInventory: number;
}

export interface TransactionReceipt {
  /** Confirmed Stellar transaction hash. */
  transactionHash: string;
  /** Ledger sequence in which the transaction was confirmed. */
  ledger?: number;
  /** ISO timestamp of confirmation. */
  confirmedAt: string;
  /** Network the transaction was submitted to. */
  network: 'testnet' | 'mainnet';
  /** Buyer wallet public key. */
  buyerAddress: string;
  /** Project / listing name. */
  projectName: string;
  /** Quantity of credits purchased. */
  quantity: number;
  /** Price per ton at time of purchase. */
  pricePerTon: number;
  /** Full fee breakdown for the settled transaction. */
  fees: FeeBreakdown;
  /** Updated inventory state after the purchase. */
  inventory: ReceiptInventoryUpdate;
  /** Stellar explorer URL for the confirmed transaction. */
  explorerUrl?: string;
}

export interface PaymentMintingProps {
  selection: CreditSelectionState;
  wallet: WalletConnection | null;
  /** Optional listing identifier for inventory tracking. */
  listingId?: string;
  /** Optional precomputed fee breakdown to display before signing. */
  feeBreakdown?: FeeBreakdown;
  /** Optional target network; defaults to the connected wallet's network. */
  network?: 'testnet' | 'mainnet';
  /** Wallet signer used to sign the assembled Soroban transaction XDR. */
  signer?: (transactionXdr: string, networkPassphrase: string) => Promise<string>;
  /** Alias for `signer` used by wallet-context integrations. */
  signTransaction?: (transactionXdr: string, networkPassphrase: string) => Promise<string>;
  /** Called once the transaction is confirmed on-chain. */
  onComplete?: (transactionHash: string, receipt?: TransactionReceipt) => void;
  /** Called when the flow fails at any stage. */
  onError?: (error: string) => void;
  /** Called when the receipt modal is dismissed. */
  onReceiptClose?: () => void;
}

export interface BuildTransactionRequest {
  selection: CreditSelectionState;
  walletPublicKey: string;
  network: 'testnet' | 'mainnet';
  idempotencyKey: string;
  /** Optional listing identifier for inventory tracking. */
  listingId?: string;
}

export interface BuildTransactionResponse {
  transactionXdr: string;
  networkPassphrase: string;
  /** Fee breakdown embedded in the built transaction. */
  feeBreakdown?: FeeBreakdown;
}

export interface SubmitTransactionRequest {
  signedTransactionXdr: string;
  network: 'testnet' | 'mainnet';
  idempotencyKey: string;
}

export interface SubmitTransactionResponse {
  transactionHash: string;
  status: 'pending' | 'confirmed' | 'failed';
  ledger?: number;
  error?: string;
}

export interface ConfirmTransactionResponse {
  transactionHash: string;
  confirmed: boolean;
  ledger?: number;
  confirmedAt?: string;
  explorerUrl?: string;
  error?: string;
}
