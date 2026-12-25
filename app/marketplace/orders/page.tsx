'use client';

import { useCallback, useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import Link from 'next/link';
import { useWallet } from '@/hooks/useWallet';
import {
  cancelLimitOrder,
  fetchOpenLimitOrders,
  submitLimitOrder,
  type LimitOrderRecord,
} from '@/lib/stellar/carbon-marketplace-orders';

const PAYMENT_TOKEN = process.env.NEXT_PUBLIC_CONTRACT_MARKETPLACE_PAYMENT_TOKEN ?? '';

function display(value: number | bigint | undefined) {
  return value === undefined ? '—' : String(value);
}

export default function MarketplaceOrdersPage() {
  const { wallet, signTransaction } = useWallet();
  const [side, setSide] = useState<'buy' | 'sell'>('buy');
  const [amount, setAmount] = useState('');
  const [price, setPrice] = useState('');
  const [expiry, setExpiry] = useState('');
  const [orders, setOrders] = useState<LimitOrderRecord[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    if (!wallet?.isConnected) return;
    try {
      setOrders(await fetchOpenLimitOrders(wallet.network, wallet.publicKey));
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to load open orders.');
    }
  }, [wallet]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const place = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!wallet) {
      setError('Connect a Stellar wallet to place an order.');
      return;
    }
    if (!PAYMENT_TOKEN) {
      setError(
        'Set NEXT_PUBLIC_CONTRACT_MARKETPLACE_PAYMENT_TOKEN to the deployed payment-token contract.'
      );
      return;
    }
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const hash = await submitLimitOrder(wallet.network, wallet.publicKey, signTransaction, {
        side,
        amount: BigInt(amount),
        priceLimit: BigInt(price),
        expiryLedger: Number(expiry),
        paymentToken: PAYMENT_TOKEN,
      });
      setMessage(`Order submitted and confirmed: ${hash}`);
      setAmount('');
      setPrice('');
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Order submission failed.');
    } finally {
      setBusy(false);
    }
  };

  const closeOrder = async (order: LimitOrderRecord) => {
    if (!wallet) return;
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const hash = await cancelLimitOrder(
        wallet.network,
        wallet.publicKey,
        signTransaction,
        BigInt(order.id)
      );
      setMessage(`Escrow refund confirmed: ${hash}`);
      await refresh();
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : 'Could not cancel the order or reclaim escrow.'
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="mx-auto max-w-5xl space-y-8 px-4 py-10">
      <div className="flex items-center justify-between gap-4">
        <div>
          <p className="text-sm text-muted-foreground">Carbon Marketplace</p>
          <h1 className="text-3xl font-semibold">Limit orders</h1>
        </div>
        <Link className="text-sm underline" href="/marketplace">
          Back to marketplace
        </Link>
      </div>
      <p className="text-sm text-muted-foreground">
        Enter quantity and price in the contract’s smallest token units (7 decimals). The contract
        escrows funds at placement; expired orders can be reclaimed after their last-valid ledger.
      </p>
      {!wallet?.isConnected && (
        <p role="status" className="rounded border p-4">
          Connect a Stellar wallet to view or place orders.
        </p>
      )}
      {error && (
        <p role="alert" className="rounded border border-red-400 p-4 text-red-700">
          {error}
        </p>
      )}
      {message && (
        <p role="status" className="rounded border border-green-500 p-4">
          {message}
        </p>
      )}
      <form onSubmit={place} className="grid gap-4 rounded-xl border p-5 md:grid-cols-2">
        <label className="grid gap-2">
          Order side
          <select
            className="rounded border p-2"
            value={side}
            onChange={(event) => setSide(event.target.value as 'buy' | 'sell')}
          >
            <option value="buy">Buy</option>
            <option value="sell">Sell</option>
          </select>
        </label>
        <label className="grid gap-2">
          Quantity (base units)
          <input
            required
            min="1"
            inputMode="numeric"
            pattern="[0-9]+"
            className="rounded border p-2"
            value={amount}
            onChange={(event) => setAmount(event.target.value)}
          />
        </label>
        <label className="grid gap-2">
          Limit price per tonne (base units)
          <input
            required
            min="1"
            inputMode="numeric"
            pattern="[0-9]+"
            className="rounded border p-2"
            value={price}
            onChange={(event) => setPrice(event.target.value)}
          />
        </label>
        <label className="grid gap-2">
          Expiry ledger
          <input
            required
            type="number"
            min="1"
            step="1"
            className="rounded border p-2"
            value={expiry}
            onChange={(event) => setExpiry(event.target.value)}
          />
        </label>
        <button
          disabled={!wallet?.isConnected || busy}
          className="rounded bg-primary px-4 py-3 text-primary-foreground disabled:opacity-50 md:col-span-2"
          type="submit"
        >
          {busy ? 'Waiting for wallet / ledger…' : `Place ${side} order`}
        </button>
      </form>
      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-xl font-semibold">Your open orders</h2>
          <button
            className="rounded border px-3 py-2"
            onClick={() => void refresh()}
            disabled={!wallet || busy}
          >
            Refresh
          </button>
        </div>
        {orders.length === 0 ? (
          <p className="rounded border p-5 text-muted-foreground">
            {wallet?.isConnected
              ? 'No open orders found.'
              : 'Connect a wallet to inspect your order book entries.'}
          </p>
        ) : (
          <div className="overflow-x-auto rounded border">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b">
                  <th className="p-3">ID</th>
                  <th className="p-3">Side</th>
                  <th className="p-3">Remaining</th>
                  <th className="p-3">Limit</th>
                  <th className="p-3">Expiry ledger</th>
                  <th className="p-3">Action</th>
                </tr>
              </thead>
              <tbody>
                {orders.map((order) => (
                  <tr className="border-b last:border-0" key={String(order.id)}>
                    <td className="p-3">{display(order.id)}</td>
                    <td className="p-3">{String(order.side)}</td>
                    <td className="p-3">{display(order.remaining)}</td>
                    <td className="p-3">{display(order.price_limit)}</td>
                    <td className="p-3">{display(order.expiry_ledger)}</td>
                    <td className="p-3">
                      <button
                        disabled={busy}
                        onClick={() => void closeOrder(order)}
                        className="rounded border px-3 py-1"
                      >
                        Cancel / refund
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </main>
  );
}
