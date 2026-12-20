import {
  Address,
  Contract,
  Networks,
  SorobanRpc,
  TransactionBuilder,
  nativeToScVal,
} from '@stellar/stellar-sdk';
import type { NetworkType } from '@/lib/types/wallet';

/** Basis points denominator matching `contracts/carbon-dex/src/lib.rs`. */
export const BPS_DENOMINATOR = 10_000;

/** Default swap fee in basis points (0.30%). */
export const DEFAULT_FEE_BPS = 30;

/** Permanently locked minimum LP shares on initial deposit. */
export const PAIR_MINIMUM_LIQUIDITY = 1_000;

/** Default slippage tolerance in basis points (0.50%). */
export const DEFAULT_SLIPPAGE_BPS = 50;

/** Maximum allowed slippage tolerance in basis points (10.00%). */
export const MAX_SLIPPAGE_BPS = 1_000;

/** Price impact threshold (%) above which the UI warns the trader. */
export const HIGH_PRICE_IMPACT_PCT = 5;

/** Stroops / 7-decimal scaling factor for Stellar assets. */
export const TOKEN_DECIMALS = 7;
export const TOKEN_SCALE = 10 ** TOKEN_DECIMALS;

export interface SwapQuoteInput {
  amountIn: number;
  reserveIn: number;
  reserveOut: number;
  feeBps?: number;
  slippageBps?: number;
}

export interface SwapQuoteResult {
  amountIn: number;
  amountOut: number;
  minAmountOut: number;
  feeAmount: number;
  spotPrice: number;
  executionPrice: number;
  priceImpactPct: number;
  highPriceImpact: boolean;
}

export interface AddLiquidityInput {
  amountA: number;
  amountB: number;
  reserveA: number;
  reserveB: number;
  totalLpShares: number;
}

export interface AddLiquidityResult {
  sharesMinted: number;
  newTotalShares: number;
  poolSharePct: number;
}

export interface RemoveLiquidityInput {
  shares: number;
  reserveA: number;
  reserveB: number;
  totalLpShares: number;
  totalAccruedFeesA?: number;
  totalAccruedFeesB?: number;
}

export interface RemoveLiquidityResult {
  amountA: number;
  amountB: number;
  poolSharePct: number;
  accruedFeesA: number;
  accruedFeesB: number;
}

/**
 * Validate slippage tolerance in basis points against protocol guardrails.
 */
export function validateSlippageBps(slippageBps: number): void {
  if (!Number.isFinite(slippageBps) || slippageBps < 0 || slippageBps > MAX_SLIPPAGE_BPS) {
    throw new Error(
      `Slippage tolerance must be between 0% and ${(MAX_SLIPPAGE_BPS / 100).toFixed(0)}%`
    );
  }
}

/**
 * Pure constant-product (x * y = k) swap quote matching `contracts/carbon-dex/src/lib.rs`:
 *   fee = amount_in * fee_bps / 10_000
 *   amount_after_fee = amount_in - fee
 *   amount_out = (reserve_out * amount_after_fee) / (reserve_in + amount_after_fee)
 */
export function calculateSwapQuote(input: SwapQuoteInput): SwapQuoteResult {
  const {
    amountIn,
    reserveIn,
    reserveOut,
    feeBps = DEFAULT_FEE_BPS,
    slippageBps = DEFAULT_SLIPPAGE_BPS,
  } = input;

  if (!Number.isFinite(amountIn) || amountIn <= 0) {
    throw new Error('Swap input amount must be positive');
  }
  if (!Number.isFinite(reserveIn) || !Number.isFinite(reserveOut) || reserveIn <= 0 || reserveOut <= 0) {
    throw new Error('Insufficient pool liquidity');
  }
  if (!Number.isFinite(feeBps) || feeBps < 0 || feeBps >= BPS_DENOMINATOR) {
    throw new Error('Invalid swap fee configuration');
  }
  validateSlippageBps(slippageBps);

  const feeAmount = (amountIn * feeBps) / BPS_DENOMINATOR;
  const amountAfterFee = amountIn - feeAmount;
  if (amountAfterFee <= 0) {
    throw new Error('Insufficient swap output after fee');
  }

  const amountOut = (reserveOut * amountAfterFee) / (reserveIn + amountAfterFee);
  if (amountOut <= 0 || amountOut >= reserveOut) {
    throw new Error('Insufficient swap output');
  }

  const minAmountOut = amountOut * (1 - slippageBps / BPS_DENOMINATOR);
  const spotPrice = reserveOut / reserveIn;
  const executionPrice = amountOut / amountIn;
  const rawImpact = spotPrice > 0 ? ((spotPrice - executionPrice) / spotPrice) * 100 : 0;
  const priceImpactPct = Math.max(0, rawImpact);

  return {
    amountIn,
    amountOut,
    minAmountOut,
    feeAmount,
    spotPrice,
    executionPrice,
    priceImpactPct,
    highPriceImpact: priceImpactPct >= HIGH_PRICE_IMPACT_PCT,
  };
}

/**
 * Check whether an observed swap output satisfies the user's minimum output guardrail.
 */
export function assertSlippageGuardrail(actualOutput: number, minAmountOut: number): void {
  if (!Number.isFinite(actualOutput) || actualOutput < minAmountOut) {
    throw new Error(
      `Slippage exceeded: output ${actualOutput.toFixed(6)} is below minimum ${minAmountOut.toFixed(6)}`
    );
  }
}

/**
 * Compute proportional LP shares minted for `add_liquidity`, matching `contracts/carbon-dex`.
 */
export function calculateAddLiquidity(input: AddLiquidityInput): AddLiquidityResult {
  const { amountA, amountB, reserveA, reserveB, totalLpShares } = input;

  if (!Number.isFinite(amountA) || !Number.isFinite(amountB) || amountA <= 0 || amountB <= 0) {
    throw new Error('Deposit amounts must be positive');
  }

  let sharesMinted: number;
  let newTotalShares: number;

  if (totalLpShares === 0) {
    const root = Math.floor(Math.sqrt(amountA * amountB));
    if (root <= PAIR_MINIMUM_LIQUIDITY) {
      throw new Error('Initial deposit is below minimum liquidity threshold');
    }
    sharesMinted = root - PAIR_MINIMUM_LIQUIDITY;
    newTotalShares = root;
  } else {
    if (reserveA <= 0 || reserveB <= 0) {
      throw new Error('Pool reserves must be positive');
    }
    const sharesA = (amountA * totalLpShares) / reserveA;
    const sharesB = (amountB * totalLpShares) / reserveB;
    sharesMinted = Math.min(sharesA, sharesB);
    if (sharesMinted <= 0) {
      throw new Error('Deposit too small to mint LP shares');
    }
    newTotalShares = totalLpShares + sharesMinted;
  }

  const poolSharePct = newTotalShares > 0 ? (sharesMinted / newTotalShares) * 100 : 0;

  return {
    sharesMinted,
    newTotalShares,
    poolSharePct,
  };
}

/**
 * Compute proportional token amounts and accrued fee share for `remove_liquidity`.
 */
export function calculateRemoveLiquidity(input: RemoveLiquidityInput): RemoveLiquidityResult {
  const {
    shares,
    reserveA,
    reserveB,
    totalLpShares,
    totalAccruedFeesA = 0,
    totalAccruedFeesB = 0,
  } = input;

  if (!Number.isFinite(shares) || shares <= 0) {
    throw new Error('Share amount must be positive');
  }
  if (!Number.isFinite(totalLpShares) || totalLpShares <= 0 || shares > totalLpShares) {
    throw new Error('Insufficient LP shares');
  }

  const ratio = shares / totalLpShares;
  const amountA = reserveA * ratio;
  const amountB = reserveB * ratio;

  if (amountA <= 0 || amountB <= 0) {
    throw new Error('Withdrawal amount too small');
  }

  return {
    amountA,
    amountB,
    poolSharePct: ratio * 100,
    accruedFeesA: totalAccruedFeesA * ratio,
    accruedFeesB: totalAccruedFeesB * ratio,
  };
}

/**
 * Compute a provider's percentage share of the pool.
 */
export function calculatePoolSharePct(userShares: number, totalLpShares: number): number {
  if (userShares <= 0 || totalLpShares <= 0) return 0;
  return Math.min(100, (userShares / totalLpShares) * 100);
}

// ── Soroban RPC helpers ───────────────────────────────────────────────────────

const SOROBAN_RPC_URLS: Record<NetworkType, string> = {
  testnet: process.env.NEXT_PUBLIC_SOROBAN_RPC_URL || 'https://soroban-testnet.stellar.org',
  mainnet: 'https://soroban-mainnet.stellar.org',
};

export function getCarbonDexContractId(): string {
  return process.env.NEXT_PUBLIC_CONTRACT_CARBON_DEX || '';
}

export function getNetworkPassphrase(network: NetworkType): string {
  return network === 'mainnet' ? Networks.PUBLIC : Networks.TESTNET;
}

export function toScaledI128(amount: number): bigint {
  return BigInt(Math.max(0, Math.floor(amount * TOKEN_SCALE)));
}

/**
 * Build an unsigned Soroban transaction XDR invoking `contracts/carbon-dex::swap`.
 */
export async function buildCarbonDexSwapTx(params: {
  publicKey: string;
  contractId: string;
  tokenIn: string;
  tokenOut: string;
  amountIn: number;
  minAmountOut: number;
  network: NetworkType;
}): Promise<string> {
  const server = new SorobanRpc.Server(SOROBAN_RPC_URLS[params.network], { allowHttp: false });
  const account = await server.getAccount(params.publicKey);
  const contract = new Contract(params.contractId);

  const tx = new TransactionBuilder(account, {
    fee: '1000000',
    networkPassphrase: getNetworkPassphrase(params.network),
  })
    .addOperation(
      contract.call(
        'swap',
        new Address(params.publicKey).toScVal(),
        new Address(params.tokenIn).toScVal(),
        new Address(params.tokenOut).toScVal(),
        nativeToScVal(toScaledI128(params.amountIn), { type: 'i128' }),
        nativeToScVal(toScaledI128(params.minAmountOut), { type: 'i128' })
      )
    )
    .setTimeout(60)
    .build();

  const prepared = await server.prepareTransaction(tx);
  return prepared.toXDR();
}

/**
 * Build an unsigned Soroban transaction XDR invoking `contracts/carbon-dex::add_liquidity`.
 */
export async function buildAddLiquidityTx(params: {
  publicKey: string;
  contractId: string;
  tokenA: string;
  tokenB: string;
  amountA: number;
  amountB: number;
  network: NetworkType;
}): Promise<string> {
  const server = new SorobanRpc.Server(SOROBAN_RPC_URLS[params.network], { allowHttp: false });
  const account = await server.getAccount(params.publicKey);
  const contract = new Contract(params.contractId);

  const tx = new TransactionBuilder(account, {
    fee: '1000000',
    networkPassphrase: getNetworkPassphrase(params.network),
  })
    .addOperation(
      contract.call(
        'add_liquidity',
        new Address(params.publicKey).toScVal(),
        new Address(params.tokenA).toScVal(),
        new Address(params.tokenB).toScVal(),
        nativeToScVal(toScaledI128(params.amountA), { type: 'i128' }),
        nativeToScVal(toScaledI128(params.amountB), { type: 'i128' })
      )
    )
    .setTimeout(60)
    .build();

  const prepared = await server.prepareTransaction(tx);
  return prepared.toXDR();
}

/**
 * Build an unsigned Soroban transaction XDR invoking `contracts/carbon-dex::remove_liquidity`.
 */
export async function buildRemoveLiquidityTx(params: {
  publicKey: string;
  contractId: string;
  tokenA: string;
  tokenB: string;
  shares: number;
  network: NetworkType;
}): Promise<string> {
  const server = new SorobanRpc.Server(SOROBAN_RPC_URLS[params.network], { allowHttp: false });
  const account = await server.getAccount(params.publicKey);
  const contract = new Contract(params.contractId);

  const tx = new TransactionBuilder(account, {
    fee: '1000000',
    networkPassphrase: getNetworkPassphrase(params.network),
  })
    .addOperation(
      contract.call(
        'remove_liquidity',
        new Address(params.publicKey).toScVal(),
        new Address(params.tokenA).toScVal(),
        new Address(params.tokenB).toScVal(),
        nativeToScVal(toScaledI128(params.shares), { type: 'i128' })
      )
    )
    .setTimeout(60)
    .build();

  const prepared = await server.prepareTransaction(tx);
  return prepared.toXDR();
}
