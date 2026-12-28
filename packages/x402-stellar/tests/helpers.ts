// Shared fixtures for the x402-stellar test suites: builds real (offline)
// Stellar payment transactions so verification exercises genuine XDR parsing.

import {
  Account,
  Asset,
  BASE_FEE,
  Keypair,
  Networks,
  Operation,
  TransactionBuilder,
  type xdr,
} from '@stellar/stellar-sdk';
import {
  encodePaymentProof,
  type ChainTransaction,
  type PaymentProof,
  type StellarNetwork,
  type TransactionLookup,
} from '../src';

/** Recipient account used by the test billing configuration. */
export const TEST_RECIPIENT = Keypair.random().publicKey();

export interface BuiltPayment {
  txHash: string;
  envelopeXdr: xdr.TransactionEnvelope;
  payer: string;
}

export interface BuildPaymentOptions {
  /** XLM amount(s) of the payment op(s); defaults to a single `0.001` XLM op. */
  amounts?: string[];
  /** Destination of the payment op(s); defaults to `TEST_RECIPIENT`. */
  destination?: string;
  /** Asset of the payment op(s); defaults to native XLM. */
  asset?: Asset;
  network?: StellarNetwork;
}

/** Build an unsigned payment transaction and derive its hash + envelope. */
export function buildPaymentTx(options: BuildPaymentOptions = {}): BuiltPayment {
  const payer = Keypair.random();
  const network = options.network ?? 'testnet';
  const account = new Account(payer.publicKey(), '42');
  const builder = new TransactionBuilder(account, {
    fee: BASE_FEE,
    networkPassphrase: network === 'public' ? Networks.PUBLIC : Networks.TESTNET,
  });

  for (const amount of options.amounts ?? ['0.001']) {
    builder.addOperation(
      Operation.payment({
        destination: options.destination ?? TEST_RECIPIENT,
        asset: options.asset ?? Asset.native(),
        amount,
      })
    );
  }

  const tx = builder.setTimeout(60).build();
  return {
    txHash: tx.hash().toString('hex'),
    envelopeXdr: tx.toEnvelope(),
    payer: payer.publicKey(),
  };
}

/** Encode an `X-PAYMENT` header value for a built payment. */
export function paymentProofHeader(
  payment: BuiltPayment,
  resource: string,
  network: StellarNetwork = 'testnet'
): string {
  const proof: PaymentProof = {
    x402Version: 1,
    network,
    txHash: payment.txHash,
    payer: payment.payer,
    resource,
  };
  return encodePaymentProof(proof);
}

/** Lookup that only knows about the supplied payments; everything else is NOT_FOUND. */
export function lookupFor(...payments: BuiltPayment[]): TransactionLookup {
  const byHash = new Map<string, ChainTransaction>(
    payments.map((payment) => [
      payment.txHash,
      { status: 'SUCCESS', envelopeXdr: payment.envelopeXdr, ledger: 12_345 },
    ])
  );
  return (txHash: string) =>
    Promise.resolve(byHash.get(txHash) ?? { status: 'NOT_FOUND' as const });
}
