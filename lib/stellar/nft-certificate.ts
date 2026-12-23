import {
  Contract,
  TransactionBuilder,
  Networks,
  nativeToScVal,
  Address,
  BASE_FEE,
} from '@stellar/stellar-sdk';
import { Horizon } from '@stellar/stellar-sdk';
import type { NetworkType } from '@/lib/types/wallet';

function getHorizonUrl(network: NetworkType): string {
  return network === 'mainnet'
    ? 'https://horizon.stellar.org'
    : 'https://horizon-testnet.stellar.org';
}

function getNetworkPassphrase(network: NetworkType): string {
  return network === 'mainnet' ? Networks.PUBLIC : Networks.TESTNET;
}

export function getMintingContractAddress(network: NetworkType): string | undefined {
  return network === 'mainnet'
    ? process.env.NFT_MINTING_CONTRACT_MAINNET
    : process.env.NFT_MINTING_CONTRACT_TESTNET;
}

export function getImpactFractionalizationContractAddress(
  network: NetworkType
): string | undefined {
  return network === 'mainnet'
    ? process.env.IMPACT_FRACTIONALIZATION_CONTRACT_MAINNET
    : process.env.IMPACT_FRACTIONALIZATION_CONTRACT_TESTNET;
}

export function getCarbonFractionalizationContractAddress(
  network: NetworkType
): string | undefined {
  return network === 'mainnet'
    ? process.env.CARBON_FRACTIONALIZATION_CONTRACT_MAINNET
    : process.env.CARBON_FRACTIONALIZATION_CONTRACT_TESTNET;
}

export type FractionalizationContractKind = 'impact' | 'carbon';

function getFractionalizationContractAddress(
  kind: FractionalizationContractKind,
  network: NetworkType
): string | undefined {
  return kind === 'carbon'
    ? getCarbonFractionalizationContractAddress(network)
    : getImpactFractionalizationContractAddress(network);
}

async function loadSourceAccount(
  server: Horizon.Server,
  preferred: string
): Promise<Horizon.AccountResponse> {
  try {
    return await server.loadAccount(preferred);
  } catch {
    const distributor =
      process.env.NEXT_PUBLIC_TREE_DISTRIBUTOR ||
      'GDB7XVIR7YF5QEPL5N7ZVGBLGETUOTZS46MPM32SYNIWZNYXCKYZDVLG';
    try {
      return await server.loadAccount(distributor);
    } catch {
      return await server.loadAccount(
        'GDB7XVIR7YF5QEPL5N7ZVGBLGETUOTZS46MPM32SYNIWZNYXCKYZDVLG'
      );
    }
  }
}

export interface BuyFractionalSharesParams {
  /** Account that signs and pays for the purchase (micro-benefactor). */
  buyer: string;
  /** Identifier of the certificate being fractionalized. */
  certificateId: string;
  /** Number of fractional shares to purchase. */
  shareAmount: number | bigint;
  /** Optional maximum price the buyer is willing to pay (in stroops). */
  maxPriceStroops?: number | bigint;
  /** Which fractionalization contract to target. Defaults to 'impact'. */
  contractKind?: FractionalizationContractKind;
  network: NetworkType;
}

export async function buildBuyFractionalSharesTransaction(
  params: BuyFractionalSharesParams
): Promise<{ transactionXdr: string; networkPassphrase: string }> {
  const { buyer, certificateId, shareAmount, maxPriceStroops, contractKind = 'impact', network } =
    params;

  const contractId = getFractionalizationContractAddress(contractKind, network);
  if (!contractId) {
    throw new Error('CONTRACT_NOT_CONFIGURED');
  }

  const server = new Horizon.Server(getHorizonUrl(network));
  const passphrase = getNetworkPassphrase(network);
  const account = await loadSourceAccount(server, buyer);

  const contract = new Contract(contractId);
  const args = [
    nativeToScVal(Address.fromString(buyer), { type: 'address' }),
    nativeToScVal(certificateId, { type: 'string' }),
    nativeToScVal(BigInt(shareAmount), { type: 'i128' }),
  ];
  if (maxPriceStroops !== undefined) {
    args.push(nativeToScVal(BigInt(maxPriceStroops), { type: 'i128' }));
  }

  const tx = new TransactionBuilder(account, {
    fee: BASE_FEE,
    networkPassphrase: passphrase,
  })
    .addOperation(contract.call('buy_shares', ...args))
    .setTimeout(300)
    .build();

  return {
    transactionXdr: tx.toXDR(),
    networkPassphrase: passphrase,
  };
}

export interface TransferFractionalSharesParams {
  /** Account that currently owns the shares and signs the transfer. */
  from: string;
  /** Recipient of the fractional shares. */
  to: string;
  /** Identifier of the certificate whose shares are transferred. */
  certificateId: string;
  /** Number of fractional shares to transfer. */
  shareAmount: number | bigint;
  /** Which fractionalization contract to target. Defaults to 'impact'. */
  contractKind?: FractionalizationContractKind;
  network: NetworkType;
}

export async function buildTransferFractionalSharesTransaction(
  params: TransferFractionalSharesParams
): Promise<{ transactionXdr: string; networkPassphrase: string }> {
  const { from, to, certificateId, shareAmount, contractKind = 'impact', network } = params;

  const contractId = getFractionalizationContractAddress(contractKind, network);
  if (!contractId) {
    throw new Error('CONTRACT_NOT_CONFIGURED');
  }

  const server = new Horizon.Server(getHorizonUrl(network));
  const passphrase = getNetworkPassphrase(network);
  const account = await loadSourceAccount(server, from);

  const contract = new Contract(contractId);
  const tx = new TransactionBuilder(account, {
    fee: BASE_FEE,
    networkPassphrase: passphrase,
  })
    .addOperation(
      contract.call(
        'transfer_shares',
        nativeToScVal(Address.fromString(from), { type: 'address' }),
        nativeToScVal(Address.fromString(to), { type: 'address' }),
        nativeToScVal(certificateId, { type: 'string' }),
        nativeToScVal(BigInt(shareAmount), { type: 'i128' })
      )
    )
    .setTimeout(300)
    .build();

  return {
    transactionXdr: tx.toXDR(),
    networkPassphrase: passphrase,
  };
}

export interface RecombineFractionsParams {
  /** Account holding the fractions that signs the recombination. */
  holder: string;
  /** Identifier of the certificate to redeem. */
  certificateId: string;
  /** Number of fractions to recombine into the underlying NFT certificate. */
  shareAmount: number | bigint;
  /** Which fractionalization contract to target. Defaults to 'impact'. */
  contractKind?: FractionalizationContractKind;
  network: NetworkType;
}

export async function buildRecombineFractionsTransaction(
  params: RecombineFractionsParams
): Promise<{ transactionXdr: string; networkPassphrase: string }> {
  const { holder, certificateId, shareAmount, contractKind = 'impact', network } = params;

  const contractId = getFractionalizationContractAddress(contractKind, network);
  if (!contractId) {
    throw new Error('CONTRACT_NOT_CONFIGURED');
  }

  const server = new Horizon.Server(getHorizonUrl(network));
  const passphrase = getNetworkPassphrase(network);
  const account = await loadSourceAccount(server, holder);

  const contract = new Contract(contractId);
  const tx = new TransactionBuilder(account, {
    fee: BASE_FEE,
    networkPassphrase: passphrase,
  })
    .addOperation(
      contract.call(
        'recombine_fractions',
        nativeToScVal(Address.fromString(holder), { type: 'address' }),
        nativeToScVal(certificateId, { type: 'string' }),
        nativeToScVal(BigInt(shareAmount), { type: 'i128' })
      )
    )
    .setTimeout(300)
    .build();

  return {
    transactionXdr: tx.toXDR(),
    networkPassphrase: passphrase,
  };
}

export async function buildMintCertificateTransaction(
  recipient: string,
  tokenId: string,
  metadataUri: string,
  network: NetworkType
): Promise<{ transactionXdr: string; networkPassphrase: string }> {
  const contractId = getMintingContractAddress(network);
  if (!contractId) {
    throw new Error('CONTRACT_NOT_CONFIGURED');
  }

  const horizonUrl = getHorizonUrl(network);
  const server = new Horizon.Server(horizonUrl);
  const passphrase = getNetworkPassphrase(network);

  // Load account. If recipient is not funded/created, fall back to distributor.
  const account = await loadSourceAccount(server, recipient);

  const contract = new Contract(contractId);
  const tx = new TransactionBuilder(account, {
    fee: BASE_FEE,
    networkPassphrase: passphrase,
  })
    .addOperation(
      contract.call(
        'mint',
        nativeToScVal(Address.fromString(recipient), { type: 'address' }),
        nativeToScVal(tokenId, { type: 'string' }),
        nativeToScVal(metadataUri, { type: 'string' })
      )
    )
    .setTimeout(300)
    .build();

  return {
    transactionXdr: tx.toXDR(),
    networkPassphrase: passphrase,
  };
}
