'use client';

import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownUp,
  CheckCircle2,
  Droplets,
  Leaf,
  Loader2,
  Percent,
  ShieldCheck,
  Wallet,
} from 'lucide-react';
import { useWalletContext } from '@/contexts/WalletContext';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  DEFAULT_FEE_BPS,
  DEFAULT_SLIPPAGE_BPS,
  MAX_SLIPPAGE_BPS,
  buildAddLiquidityTx,
  buildCarbonDexSwapTx,
  buildRemoveLiquidityTx,
  calculateAddLiquidity,
  calculatePoolSharePct,
  calculateRemoveLiquidity,
  calculateSwapQuote,
  getCarbonDexContractId,
  getNetworkPassphrase,
  validateSlippageBps,
} from '@/lib/stellar/carbon-dex';

interface PoolSnapshot {
  reserveCarbon: number;
  reserveUsdc: number;
  totalLpShares: number;
  feeBps: number;
  totalAccruedFeesCarbon: number;
  totalAccruedFeesUsdc: number;
}

const INITIAL_POOL: PoolSnapshot = {
  reserveCarbon: 42_500,
  reserveUsdc: 637_500,
  totalLpShares: 164_601,
  feeBps: DEFAULT_FEE_BPS,
  totalAccruedFeesCarbon: 312.4,
  totalAccruedFeesUsdc: 4_686.0,
};

const SLIPPAGE_PRESETS_BPS = [10, 50, 100]; // 0.1%, 0.5%, 1.0%

function formatNum(value: number, decimals = 2): string {
  if (!Number.isFinite(value)) return '0.00';
  return value.toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

export function CarbonDexAmm() {
  const { wallet, connect, signTransaction, isLoading: walletLoading } = useWalletContext();

  const [pool, setPool] = useState<PoolSnapshot>(INITIAL_POOL);
  const [userLpShares, setUserLpShares] = useState<number>(8_230);

  // Swap state
  const [direction, setDirection] = useState<'CARBON_TO_USDC' | 'USDC_TO_CARBON'>('CARBON_TO_USDC');
  const [swapInput, setSwapInput] = useState<string>('100');
  const [slippageBps, setSlippageBps] = useState<number>(DEFAULT_SLIPPAGE_BPS);
  const [customSlippage, setCustomSlippage] = useState<string>('');

  // Liquidity state
  const [liquidityMode, setLiquidityMode] = useState<'deposit' | 'withdraw'>('deposit');
  const [depositCarbon, setDepositCarbon] = useState<string>('100');
  const [depositUsdc, setDepositUsdc] = useState<string>('1500');
  const [withdrawPct, setWithdrawPct] = useState<number>(25);

  // Tx status
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [statusMessage, setStatusMessage] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  const spotPriceUsdcPerCarbon =
    pool.reserveCarbon > 0 ? pool.reserveUsdc / pool.reserveCarbon : 0;
  const tvlUsd = pool.reserveUsdc * 2;
  const userPoolSharePct = calculatePoolSharePct(userLpShares, pool.totalLpShares);

  const userUnderlying = useMemo(() => {
    if (userLpShares <= 0 || pool.totalLpShares <= 0) {
      return { carbon: 0, usdc: 0, feesCarbon: 0, feesUsdc: 0 };
    }
    const ratio = userLpShares / pool.totalLpShares;
    return {
      carbon: pool.reserveCarbon * ratio,
      usdc: pool.reserveUsdc * ratio,
      feesCarbon: pool.totalAccruedFeesCarbon * ratio,
      feesUsdc: pool.totalAccruedFeesUsdc * ratio,
    };
  }, [userLpShares, pool]);

  const parsedSwapIn = Number(swapInput);
  const swapQuote = useMemo(() => {
    if (!Number.isFinite(parsedSwapIn) || parsedSwapIn <= 0) return null;
    try {
      const reserveIn = direction === 'CARBON_TO_USDC' ? pool.reserveCarbon : pool.reserveUsdc;
      const reserveOut = direction === 'CARBON_TO_USDC' ? pool.reserveUsdc : pool.reserveCarbon;
      return calculateSwapQuote({
        amountIn: parsedSwapIn,
        reserveIn,
        reserveOut,
        feeBps: pool.feeBps,
        slippageBps,
      });
    } catch {
      return null;
    }
  }, [parsedSwapIn, direction, pool, slippageBps]);

  const slippageError = useMemo(() => {
    try {
      validateSlippageBps(slippageBps);
      return null;
    } catch (err) {
      return err instanceof Error ? err.message : 'Invalid slippage tolerance';
    }
  }, [slippageBps]);

  const depositPreview = useMemo(() => {
    const a = Number(depositCarbon);
    const b = Number(depositUsdc);
    if (!Number.isFinite(a) || !Number.isFinite(b) || a <= 0 || b <= 0) return null;
    try {
      return calculateAddLiquidity({
        amountA: a,
        amountB: b,
        reserveA: pool.reserveCarbon,
        reserveB: pool.reserveUsdc,
        totalLpShares: pool.totalLpShares,
      });
    } catch {
      return null;
    }
  }, [depositCarbon, depositUsdc, pool]);

  const withdrawShares = useMemo(
    () => Math.floor((userLpShares * withdrawPct) / 100),
    [userLpShares, withdrawPct]
  );

  const withdrawPreview = useMemo(() => {
    if (withdrawShares <= 0 || pool.totalLpShares <= 0) return null;
    try {
      return calculateRemoveLiquidity({
        shares: withdrawShares,
        reserveA: pool.reserveCarbon,
        reserveB: pool.reserveUsdc,
        totalLpShares: pool.totalLpShares,
        totalAccruedFeesA: pool.totalAccruedFeesCarbon,
        totalAccruedFeesB: pool.totalAccruedFeesUsdc,
      });
    } catch {
      return null;
    }
  }, [withdrawShares, pool]);

  const handleCustomSlippageChange = (val: string) => {
    setCustomSlippage(val);
    const pct = Number(val);
    if (val.trim() === '') {
      setSlippageBps(DEFAULT_SLIPPAGE_BPS);
      return;
    }
    if (Number.isFinite(pct)) {
      setSlippageBps(Math.round(pct * 100));
    }
  };

  const handleDepositCarbonChange = (val: string) => {
    setDepositCarbon(val);
    const num = Number(val);
    if (Number.isFinite(num) && num > 0 && spotPriceUsdcPerCarbon > 0) {
      setDepositUsdc((num * spotPriceUsdcPerCarbon).toFixed(2));
    }
  };

  const handleConnectWallet = async (type: 'freighter' | 'xbull') => {
    setStatusMessage(null);
    try {
      await connect(type, 'testnet');
    } catch (err) {
      setStatusMessage({
        type: 'error',
        text: err instanceof Error ? err.message : `Failed to connect ${type}`,
      });
    }
  };

  const handleSwap = async (preferredWallet?: 'freighter' | 'xbull') => {
    setStatusMessage(null);
    if (!swapQuote || slippageError) return;

    setIsSubmitting(true);
    try {
      let activeWallet = wallet;
      if (!activeWallet && preferredWallet) {
        await connect(preferredWallet, 'testnet');
      }

      const contractId = getCarbonDexContractId();
      const tokenCarbon = process.env.NEXT_PUBLIC_CONTRACT_CARBON_CREDITS || '';
      const tokenUsdc = process.env.NEXT_PUBLIC_USDC_ISSUER || '';

      if (activeWallet && contractId && tokenCarbon && tokenUsdc) {
        const xdr = await buildCarbonDexSwapTx({
          publicKey: activeWallet.publicKey,
          contractId,
          tokenIn: direction === 'CARBON_TO_USDC' ? tokenCarbon : tokenUsdc,
          tokenOut: direction === 'CARBON_TO_USDC' ? tokenUsdc : tokenCarbon,
          amountIn: swapQuote.amountIn,
          minAmountOut: swapQuote.minAmountOut,
          network: activeWallet.network,
        });
        await signTransaction(xdr, getNetworkPassphrase(activeWallet.network));
      }

      setPool((prev) =>
        direction === 'CARBON_TO_USDC'
          ? {
              ...prev,
              reserveCarbon: prev.reserveCarbon + swapQuote.amountIn,
              reserveUsdc: prev.reserveUsdc - swapQuote.amountOut,
              totalAccruedFeesCarbon: prev.totalAccruedFeesCarbon + swapQuote.feeAmount,
            }
          : {
              ...prev,
              reserveUsdc: prev.reserveUsdc + swapQuote.amountIn,
              reserveCarbon: prev.reserveCarbon - swapQuote.amountOut,
              totalAccruedFeesUsdc: prev.totalAccruedFeesUsdc + swapQuote.feeAmount,
            }
      );

      const inSym = direction === 'CARBON_TO_USDC' ? 'CARBON' : 'USDC';
      const outSym = direction === 'CARBON_TO_USDC' ? 'USDC' : 'CARBON';
      setStatusMessage({
        type: 'success',
        text: `Swapped ${formatNum(swapQuote.amountIn)} ${inSym} for ${formatNum(swapQuote.amountOut, 4)} ${outSym}.`,
      });
    } catch (err) {
      setStatusMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'Swap failed',
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDeposit = async () => {
    setStatusMessage(null);
    if (!depositPreview) return;

    const amountA = Number(depositCarbon);
    const amountB = Number(depositUsdc);
    setIsSubmitting(true);
    try {
      const contractId = getCarbonDexContractId();
      const tokenCarbon = process.env.NEXT_PUBLIC_CONTRACT_CARBON_CREDITS || '';
      const tokenUsdc = process.env.NEXT_PUBLIC_USDC_ISSUER || '';

      if (wallet && contractId && tokenCarbon && tokenUsdc) {
        const xdr = await buildAddLiquidityTx({
          publicKey: wallet.publicKey,
          contractId,
          tokenA: tokenCarbon,
          tokenB: tokenUsdc,
          amountA,
          amountB,
          network: wallet.network,
        });
        await signTransaction(xdr, getNetworkPassphrase(wallet.network));
      }

      setPool((prev) => ({
        ...prev,
        reserveCarbon: prev.reserveCarbon + amountA,
        reserveUsdc: prev.reserveUsdc + amountB,
        totalLpShares: depositPreview.newTotalShares,
      }));
      setUserLpShares((prev) => prev + depositPreview.sharesMinted);

      setStatusMessage({
        type: 'success',
        text: `Added ${formatNum(amountA)} CARBON + ${formatNum(amountB)} USDC and minted ${formatNum(depositPreview.sharesMinted)} LP shares.`,
      });
    } catch (err) {
      setStatusMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'Deposit failed',
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleWithdraw = async () => {
    setStatusMessage(null);
    if (!withdrawPreview || withdrawShares <= 0) return;

    setIsSubmitting(true);
    try {
      const contractId = getCarbonDexContractId();
      const tokenCarbon = process.env.NEXT_PUBLIC_CONTRACT_CARBON_CREDITS || '';
      const tokenUsdc = process.env.NEXT_PUBLIC_USDC_ISSUER || '';

      if (wallet && contractId && tokenCarbon && tokenUsdc) {
        const xdr = await buildRemoveLiquidityTx({
          publicKey: wallet.publicKey,
          contractId,
          tokenA: tokenCarbon,
          tokenB: tokenUsdc,
          shares: withdrawShares,
          network: wallet.network,
        });
        await signTransaction(xdr, getNetworkPassphrase(wallet.network));
      }

      setPool((prev) => ({
        ...prev,
        reserveCarbon: Math.max(0, prev.reserveCarbon - withdrawPreview.amountA),
        reserveUsdc: Math.max(0, prev.reserveUsdc - withdrawPreview.amountB),
        totalLpShares: Math.max(0, prev.totalLpShares - withdrawShares),
      }));
      setUserLpShares((prev) => Math.max(0, prev - withdrawShares));

      setStatusMessage({
        type: 'success',
        text: `Withdrew ${formatNum(withdrawPreview.amountA)} CARBON + ${formatNum(withdrawPreview.amountB)} USDC.`,
      });
    } catch (err) {
      setStatusMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'Withdrawal failed',
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  const inSymbol = direction === 'CARBON_TO_USDC' ? 'CARBON' : 'USDC';
  const outSymbol = direction === 'CARBON_TO_USDC' ? 'USDC' : 'CARBON';

  return (
    <div className="mx-auto max-w-4xl space-y-6 px-4 py-8">
      {/* Header & Wallet Connection */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <Leaf className="h-6 w-6 text-emerald-600" />
            <h1 className="text-2xl font-bold tracking-tight">Carbon DEX — AMM Liquidity Pool</h1>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            Instant CARBON / USDC swaps and constant-product liquidity provision powered by{' '}
            <code className="rounded bg-muted px-1 py-0.5 text-xs">contracts/carbon-dex</code>.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {wallet ? (
            <Badge variant="secondary" className="gap-1.5 px-3 py-1.5 text-xs">
              <Wallet className="h-3.5 w-3.5 text-emerald-600" />
              {wallet.type.toUpperCase()} · {wallet.publicKey.slice(0, 6)}...
              {wallet.publicKey.slice(-4)}
            </Badge>
          ) : (
            <>
              <Button
                size="sm"
                variant="outline"
                disabled={walletLoading}
                onClick={() => handleConnectWallet('freighter')}
              >
                <Wallet className="mr-1.5 h-4 w-4" />
                Connect Freighter
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={walletLoading}
                onClick={() => handleConnectWallet('xbull')}
              >
                <Wallet className="mr-1.5 h-4 w-4" />
                Connect xBull
              </Button>
            </>
          )}
        </div>
      </div>

      {/* Pool Metrics */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Spot Price</p>
            <p className="mt-1 text-lg font-semibold">
              ${formatNum(spotPriceUsdcPerCarbon, 2)} <span className="text-xs font-normal">USDC/CARBON</span>
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Total Value Locked</p>
            <p className="mt-1 text-lg font-semibold">${formatNum(tvlUsd, 0)}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Pool Reserves</p>
            <p className="mt-1 text-sm font-medium">
              {formatNum(pool.reserveCarbon, 0)} CARBON / {formatNum(pool.reserveUsdc, 0)} USDC
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Swap Fee (LP)</p>
            <p className="mt-1 text-lg font-semibold">{(pool.feeBps / 100).toFixed(2)}%</p>
          </CardContent>
        </Card>
      </div>

      {statusMessage && (
        <Alert variant={statusMessage.type === 'error' ? 'destructive' : 'default'}>
          {statusMessage.type === 'success' ? (
            <CheckCircle2 className="h-4 w-4 text-emerald-600" />
          ) : (
            <AlertTriangle className="h-4 w-4" />
          )}
          <AlertDescription>{statusMessage.text}</AlertDescription>
        </Alert>
      )}

      {/* Main AMM Tabs */}
      <Tabs defaultValue="swap" className="w-full">
        <TabsList className="grid w-full grid-cols-2">
          <TabsTrigger value="swap">
            <ArrowDownUp className="mr-2 h-4 w-4" />
            Swap
          </TabsTrigger>
          <TabsTrigger value="liquidity">
            <Droplets className="mr-2 h-4 w-4" />
            Liquidity Pool
          </TabsTrigger>
        </TabsList>

        {/* SWAP TAB */}
        <TabsContent value="swap" className="mt-4">
          <Card>
            <CardHeader>
              <CardTitle>Instant Swap</CardTitle>
              <CardDescription>
                Live constant-product quote with price impact, slippage guardrails, and 1-click
                Freighter/xBull signing.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-5">
              {/* Input Token */}
              <div className="space-y-2">
                <Label htmlFor="swap-input">You pay ({inSymbol})</Label>
                <Input
                  id="swap-input"
                  type="number"
                  min="0"
                  step="any"
                  value={swapInput}
                  onChange={(e) => setSwapInput(e.target.value)}
                  placeholder="0.00"
                />
              </div>

              <div className="flex justify-center">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    setDirection((d) =>
                      d === 'CARBON_TO_USDC' ? 'USDC_TO_CARBON' : 'CARBON_TO_USDC'
                    )
                  }
                >
                  <ArrowDownUp className="mr-1.5 h-4 w-4" />
                  Flip Pair
                </Button>
              </div>

              {/* Output Token */}
              <div className="space-y-2">
                <Label htmlFor="swap-output">Estimated receive ({outSymbol})</Label>
                <Input
                  id="swap-output"
                  readOnly
                  value={swapQuote ? formatNum(swapQuote.amountOut, 4) : '0.0000'}
                  className="bg-muted/50 font-medium"
                />
              </div>

              {/* Slippage Tolerance */}
              <div className="space-y-2 rounded-lg border p-3">
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-1.5 text-sm font-medium">
                    <Percent className="h-4 w-4 text-muted-foreground" />
                    Slippage Tolerance
                  </span>
                  <span className="text-xs text-muted-foreground">
                    Max {(MAX_SLIPPAGE_BPS / 100).toFixed(0)}%
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {SLIPPAGE_PRESETS_BPS.map((bps) => (
                    <Button
                      key={bps}
                      type="button"
                      size="sm"
                      variant={slippageBps === bps && !customSlippage ? 'default' : 'outline'}
                      onClick={() => {
                        setSlippageBps(bps);
                        setCustomSlippage('');
                      }}
                    >
                      {(bps / 100).toFixed(1)}%
                    </Button>
                  ))}
                  <Input
                    type="number"
                    min="0"
                    max={MAX_SLIPPAGE_BPS / 100}
                    step="0.1"
                    placeholder="Custom %"
                    value={customSlippage}
                    onChange={(e) => handleCustomSlippageChange(e.target.value)}
                    className="h-8 w-28 text-xs"
                  />
                </div>
                {slippageError && (
                  <p className="text-xs font-medium text-destructive">{slippageError}</p>
                )}
              </div>

              {/* Quote Breakdown */}
              {swapQuote && (
                <div className="space-y-1.5 rounded-lg bg-muted/40 p-3 text-sm">
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Execution Price</span>
                    <span>
                      1 {inSymbol} = {formatNum(swapQuote.executionPrice, 4)} {outSymbol}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Price Impact</span>
                    <span
                      className={
                        swapQuote.highPriceImpact
                          ? 'font-semibold text-destructive'
                          : 'font-medium text-emerald-600'
                      }
                    >
                      {swapQuote.priceImpactPct.toFixed(2)}%
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Minimum Received (Slippage Guard)</span>
                    <span>
                      {formatNum(swapQuote.minAmountOut, 4)} {outSymbol}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">LP Fee ({(pool.feeBps / 100).toFixed(2)}%)</span>
                    <span>
                      {formatNum(swapQuote.feeAmount, 4)} {inSymbol}
                    </span>
                  </div>
                </div>
              )}

              {swapQuote?.highPriceImpact && (
                <Alert variant="destructive">
                  <AlertTriangle className="h-4 w-4" />
                  <AlertDescription>
                    High price impact ({swapQuote.priceImpactPct.toFixed(2)}%). Consider splitting
                    this trade into smaller swaps.
                  </AlertDescription>
                </Alert>
              )}

              {/* 1-Click Signing Actions */}
              {wallet ? (
                <Button
                  className="w-full"
                  disabled={!swapQuote || Boolean(slippageError) || isSubmitting}
                  onClick={() => handleSwap()}
                >
                  {isSubmitting ? (
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  ) : (
                    <ShieldCheck className="mr-2 h-4 w-4" />
                  )}
                  Sign & Swap with {wallet.type.toUpperCase()}
                </Button>
              ) : (
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <Button
                    disabled={!swapQuote || Boolean(slippageError) || isSubmitting}
                    onClick={() => handleSwap('freighter')}
                  >
                    <ShieldCheck className="mr-2 h-4 w-4" />
                    1-Click Swap (Freighter)
                  </Button>
                  <Button
                    variant="secondary"
                    disabled={!swapQuote || Boolean(slippageError) || isSubmitting}
                    onClick={() => handleSwap('xbull')}
                  >
                    <ShieldCheck className="mr-2 h-4 w-4" />
                    1-Click Swap (xBull)
                  </Button>
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* LIQUIDITY TAB */}
        <TabsContent value="liquidity" className="mt-4 space-y-4">
          {/* Position & Accrued Fees Card */}
          <Card>
            <CardHeader>
              <CardTitle>Your LP Position & Accrued Fees</CardTitle>
              <CardDescription>
                Proportional ownership of the CARBON / USDC pool and accumulated 0.30% swap fees.
              </CardDescription>
            </CardHeader>
            <CardContent className="grid grid-cols-2 gap-4 sm:grid-cols-4">
              <div>
                <p className="text-xs text-muted-foreground">LP Shares</p>
                <p className="text-lg font-semibold">{formatNum(userLpShares, 0)}</p>
              </div>
              <div>
                <p className="text-xs text-muted-foreground">Pool Share</p>
                <p className="text-lg font-semibold">{userPoolSharePct.toFixed(2)}%</p>
              </div>
              <div>
                <p className="text-xs text-muted-foreground">Pooled Assets</p>
                <p className="text-sm font-medium">
                  {formatNum(userUnderlying.carbon, 1)} CARBON
                </p>
                <p className="text-sm font-medium">
                  {formatNum(userUnderlying.usdc, 2)} USDC
                </p>
              </div>
              <div>
                <p className="text-xs text-muted-foreground">Accrued LP Fees</p>
                <p className="text-sm font-medium text-emerald-600">
                  +{formatNum(userUnderlying.feesCarbon, 3)} CARBON
                </p>
                <p className="text-sm font-medium text-emerald-600">
                  +{formatNum(userUnderlying.feesUsdc, 2)} USDC
                </p>
              </div>
            </CardContent>
          </Card>

          {/* Deposit / Withdraw Card */}
          <Card>
            <CardHeader>
              <div className="flex items-center justify-between">
                <div>
                  <CardTitle>Manage Liquidity</CardTitle>
                  <CardDescription>
                    Deposit or withdraw CARBON + USDC pairs against the AMM pool.
                  </CardDescription>
                </div>
                <div className="flex gap-1">
                  <Button
                    size="sm"
                    variant={liquidityMode === 'deposit' ? 'default' : 'outline'}
                    onClick={() => setLiquidityMode('deposit')}
                  >
                    Deposit
                  </Button>
                  <Button
                    size="sm"
                    variant={liquidityMode === 'withdraw' ? 'default' : 'outline'}
                    onClick={() => setLiquidityMode('withdraw')}
                  >
                    Withdraw
                  </Button>
                </div>
              </div>
            </CardHeader>

            <CardContent className="space-y-4">
              {liquidityMode === 'deposit' ? (
                <>
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div className="space-y-2">
                      <Label htmlFor="deposit-carbon">CARBON Amount</Label>
                      <Input
                        id="deposit-carbon"
                        type="number"
                        min="0"
                        step="any"
                        value={depositCarbon}
                        onChange={(e) => handleDepositCarbonChange(e.target.value)}
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="deposit-usdc">USDC Amount</Label>
                      <Input
                        id="deposit-usdc"
                        type="number"
                        min="0"
                        step="any"
                        value={depositUsdc}
                        onChange={(e) => setDepositUsdc(e.target.value)}
                      />
                    </div>
                  </div>

                  {depositPreview && (
                    <div className="space-y-1 rounded-lg bg-muted/40 p-3 text-sm">
                      <div className="flex justify-between">
                        <span className="text-muted-foreground">LP Shares to Mint</span>
                        <span className="font-medium">
                          {formatNum(depositPreview.sharesMinted, 2)}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-muted-foreground">Added Pool Share</span>
                        <span className="font-medium">
                          {depositPreview.poolSharePct.toFixed(3)}%
                        </span>
                      </div>
                    </div>
                  )}

                  <Button
                    className="w-full"
                    disabled={!depositPreview || isSubmitting}
                    onClick={handleDeposit}
                  >
                    {isSubmitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                    Deposit CARBON + USDC
                  </Button>
                </>
              ) : (
                <>
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <Label>Withdraw Percentage</Label>
                      <span className="text-sm font-semibold">{withdrawPct}%</span>
                    </div>
                    <div className="flex gap-2">
                      {[25, 50, 75, 100].map((pct) => (
                        <Button
                          key={pct}
                          type="button"
                          size="sm"
                          variant={withdrawPct === pct ? 'default' : 'outline'}
                          onClick={() => setWithdrawPct(pct)}
                        >
                          {pct}%
                        </Button>
                      ))}
                    </div>
                  </div>

                  {withdrawPreview && (
                    <div className="space-y-1 rounded-lg bg-muted/40 p-3 text-sm">
                      <div className="flex justify-between">
                        <span className="text-muted-foreground">LP Shares Burned</span>
                        <span className="font-medium">{formatNum(withdrawShares, 0)}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-muted-foreground">Estimated CARBON Out</span>
                        <span className="font-medium">
                          {formatNum(withdrawPreview.amountA, 4)} CARBON
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-muted-foreground">Estimated USDC Out</span>
                        <span className="font-medium">
                          {formatNum(withdrawPreview.amountB, 2)} USDC
                        </span>
                      </div>
                    </div>
                  )}

                  <Button
                    className="w-full"
                    variant="destructive"
                    disabled={!withdrawPreview || isSubmitting}
                    onClick={handleWithdraw}
                  >
                    {isSubmitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                    Withdraw Liquidity
                  </Button>
                </>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
