import {
  Address,
  Contract,
  Networks,
  nativeToScVal,
  scValToNative,
  SorobanRpc,
  TransactionBuilder,
} from '@stellar/stellar-sdk';
import type { xdr } from '@stellar/stellar-sdk';
import type { NetworkType } from '@/lib/types/wallet';

export interface LimitOrderRecord {
  id: number | bigint;
  side: 'Buy' | 'Sell';
  owner: string;
  remaining: number | bigint;
  total_amount: number | bigint;
  price_limit: number | bigint;
  escrowed: number | bigint;
  expiry_ledger: number;
  status: string;
}

const networkConfig = (network: NetworkType) => ({
  rpcUrl:
    network === 'mainnet'
      ? process.env.NEXT_PUBLIC_SOROBAN_RPC_URL_MAINNET ||
        'https://soroban-rpc.mainnet.stellar.gateway.fm'
      : process.env.NEXT_PUBLIC_SOROBAN_RPC_URL || 'https://soroban-testnet.stellar.org',
  passphrase: network === 'mainnet' ? Networks.PUBLIC : Networks.TESTNET,
});

function marketplaceContract(): Contract {
  const id = process.env.NEXT_PUBLIC_CONTRACT_CARBON_MARKETPLACE;
  if (!id) throw new Error('Carbon Marketplace contract is not configured for this network.');
  return new Contract(id);
}

function scAddress(value: string) {
  return new Address(value).toScVal();
}

function scI128(value: bigint) {
  return nativeToScVal(value, { type: 'i128' });
}

async function simulate(
  network: NetworkType,
  publicKey: string,
  method: string,
  args: xdr.ScVal[]
): Promise<{
  server: SorobanRpc.Server;
  tx: ReturnType<TransactionBuilder['build']>;
  result: SorobanRpc.Api.SimulateTransactionSuccessResponse;
}> {
  const config = networkConfig(network);
  const server = new SorobanRpc.Server(config.rpcUrl, { allowHttp: false });
  const account = await server.getAccount(publicKey);
  const tx = new TransactionBuilder(account, {
    fee: '1000000',
    networkPassphrase: config.passphrase,
  })
    .addOperation(marketplaceContract().call(method, ...args))
    .setTimeout(60)
    .build();
  const result = await server.simulateTransaction(tx);
  if (SorobanRpc.Api.isSimulationError(result)) {
    const message = result.error ?? 'Contract simulation failed';
    if (/insufficient|balance/i.test(message))
      throw new Error('Insufficient token balance for the order escrow.');
    throw new Error(message);
  }
  return { server, tx, result };
}

export async function fetchOpenLimitOrders(
  network: NetworkType,
  publicKey: string
): Promise<LimitOrderRecord[]> {
  const { result } = await simulate(network, publicKey, 'get_open_orders', [scAddress(publicKey)]);
  const retval = result.result?.retval;
  if (!retval) return [];
  return (scValToNative(retval) as LimitOrderRecord[]) ?? [];
}

export async function submitLimitOrder(
  network: NetworkType,
  publicKey: string,
  signTransaction: (xdr: string, passphrase: string) => Promise<string>,
  input: {
    side: 'buy' | 'sell';
    amount: bigint;
    priceLimit: bigint;
    expiryLedger: number;
    paymentToken: string;
  }
): Promise<string> {
  if (input.amount <= 0n || input.priceLimit <= 0n)
    throw new Error('Amount and price must be positive.');
  if (!Number.isSafeInteger(input.expiryLedger) || input.expiryLedger <= 0)
    throw new Error('Expiry ledger must be a positive safe integer.');
  const method =
    input.side === 'buy' ? 'place_buy_order_with_expiry' : 'place_sell_order_with_expiry';
  const args =
    input.side === 'buy'
      ? [
          scAddress(publicKey),
          scAddress(input.paymentToken),
          scI128(input.amount),
          scI128(input.priceLimit),
          nativeToScVal(input.expiryLedger, { type: 'u32' }),
        ]
      : [
          scAddress(publicKey),
          scAddress(publicKey),
          scAddress(input.paymentToken),
          scI128(input.amount),
          scI128(input.priceLimit),
          nativeToScVal(input.expiryLedger, { type: 'u32' }),
        ];
  const { server, tx, result } = await simulate(network, publicKey, method, args);
  const config = networkConfig(network);
  const prepared = SorobanRpc.assembleTransaction(tx, result).build();
  const signedXdr = await signTransaction(prepared.toXDR(), config.passphrase);
  const signed = TransactionBuilder.fromXDR(signedXdr, config.passphrase);
  const submitted = await server.sendTransaction(signed);
  if (submitted.status === 'ERROR')
    throw new Error(
      submitted.errorResult?.toXDR('base64') ?? 'Transaction rejected by Soroban RPC.'
    );
  for (let attempt = 0; attempt < 30; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    const status = await server.getTransaction(submitted.hash);
    if (status.status === 'SUCCESS') return submitted.hash;
    if (status.status === 'FAILED') throw new Error('Order transaction failed on ledger.');
  }
  throw new Error(`Transaction ${submitted.hash} is still pending; check the Stellar explorer.`);
}

export async function cancelLimitOrder(
  network: NetworkType,
  publicKey: string,
  signTransaction: (xdr: string, passphrase: string) => Promise<string>,
  orderId: bigint
): Promise<string> {
  const { server, tx, result } = await simulate(network, publicKey, 'cancel_order', [
    scAddress(publicKey),
    nativeToScVal(orderId, { type: 'u64' }),
  ]);
  return signAndSubmit(network, signTransaction, server, tx, result);
}

export async function expireLimitOrder(
  network: NetworkType,
  publicKey: string,
  signTransaction: (xdr: string, passphrase: string) => Promise<string>,
  orderId: bigint
): Promise<string> {
  const { server, tx, result } = await simulate(network, publicKey, 'expire_order', [
    nativeToScVal(orderId, { type: 'u64' }),
  ]);
  return signAndSubmit(network, signTransaction, server, tx, result);
}

async function signAndSubmit(
  network: NetworkType,
  signTransaction: (xdr: string, passphrase: string) => Promise<string>,
  server: SorobanRpc.Server,
  tx: ReturnType<TransactionBuilder['build']>,
  result: SorobanRpc.Api.SimulateTransactionSuccessResponse
): Promise<string> {
  const passphrase = networkConfig(network).passphrase;
  const prepared = SorobanRpc.assembleTransaction(tx, result).build();
  const signed = TransactionBuilder.fromXDR(
    await signTransaction(prepared.toXDR(), passphrase),
    passphrase
  );
  const submitted = await server.sendTransaction(signed);
  if (submitted.status === 'ERROR')
    throw new Error(
      submitted.errorResult?.toXDR('base64') ?? 'Transaction rejected by Soroban RPC.'
    );
  for (let attempt = 0; attempt < 30; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    const status = await server.getTransaction(submitted.hash);
    if (status.status === 'SUCCESS') return submitted.hash;
    if (status.status === 'FAILED') throw new Error('Order transaction failed on ledger.');
  }
  throw new Error(`Transaction ${submitted.hash} is still pending; check the Stellar explorer.`);
}
