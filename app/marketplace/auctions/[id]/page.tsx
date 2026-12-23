'use client';

import { use, useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/molecules/Card';
import { Button } from '@/components/atoms/Button';
import { Input } from '@/components/atoms/Input';
import { Badge } from '@/components/atoms/Badge';
import { Text } from '@/components/atoms/Text';
import { useWallet } from '@/hooks/useWallet';

interface Bid {
  id: string;
  auctionId: string;
  bidder: string;
  quantity: number;
  pricePerCredit: number;
  totalPrice: number;
  createdAt: string;
  status: 'leading' | 'outbid' | 'winner' | 'refundable' | 'refunded';
}

interface Auction {
  id: string;
  seller: string;
  projectId: string;
  quantity: number;
  reservePrice: number;
  endAt: string;
  createdAt: string;
  status: 'open' | 'ended' | 'finalized' | 'cancelled';
  leadingBidId: string | null;
  bids: Bid[];
}

function short(id: string) {
  if (id.length <= 16) return id;
  return `${id.slice(0, 8)}...${id.slice(-6)}`;
}

function money(n: number) {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(n);
}

export default function AuctionDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { wallet } = useWallet();
  const isConnected = !!wallet?.isConnected;
  const address = wallet?.publicKey ?? null;
  const [auction, setAuction] = useState<Auction | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [price, setPrice] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const res = await fetch(`/api/marketplace/auctions/${id}`, { cache: 'no-store' });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || 'Failed to load auction');
      setAuction(body.auction as Auction);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load auction');
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => { void load(); }, [load]);

  const leader = useMemo(() => auction?.bids.find((b) => b.id === auction.leadingBidId) ?? null, [auction]);
  const minNext = useMemo(() => {
    if (!auction) return 0;
    const base = leader ? leader.pricePerCredit : auction.reservePrice;
    return leader ? base + 0.01 : base;
  }, [auction, leader]);

  useEffect(() => {
    if (minNext > 0 && !price) setPrice(String(minNext));
  }, [minNext, price]);

  const isSeller = !!address && !!auction && address === auction.seller;
  const canBid = !!auction && auction.status === 'open' && isConnected && !isSeller;
  const canFinalize = !!auction && isSeller && auction.status === 'ended';

  async function placeBid(e: React.FormEvent) {
    e.preventDefault();
    if (!auction || !address) return;
    setBusy('bid');
    setNotice(null);
    try {
      const res = await fetch(`/api/marketplace/auctions/${auction.id}/bids`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-wallet-address': address },
        body: JSON.stringify({ quantity: auction.quantity, pricePerCredit: Number(price) }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || 'Unable to place bid');
      setNotice('Bid placed. You are the current leader.');
      setPrice('');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to place bid');
    } finally {
      setBusy(null);
    }
  }

  async function finalize() {
    if (!auction || !address) return;
    setBusy('finalize');
    setNotice(null);
    try {
      const res = await fetch(`/api/marketplace/auctions/${auction.id}/finalize`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-wallet-address': address },
        body: JSON.stringify({}),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || 'Unable to finalize');
      setNotice('Auction finalized. The highest bid won.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to finalize');
    } finally {
      setBusy(null);
    }
  }

  async function withdrawRefund(bidId: string) {
    if (!auction || !address) return;
    setBusy(`refund:${bidId}`);
    setNotice(null);
    try {
      const res = await fetch(`/api/marketplace/auctions/${auction.id}/bids/${bidId}/refund`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-wallet-address': address },
        body: JSON.stringify({}),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || 'Unable to withdraw refund');
      setNotice('Refund marked as withdrawn.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to withdraw refund');
    } finally {
      setBusy(null);
    }
  }

  if (loading) {
    return <main className="min-h-screen bg-background py-8"><div className="mx-auto max-w-4xl px-4">Loading auction...</div></main>;
  }
  if (error && !auction) {
    return <main className="min-h-screen bg-background py-8"><div className="mx-auto max-w-4xl px-4 space-y-4"><p className="text-red-600" role="alert">{error}</p><Link href="/marketplace"><Button variant="outline">Back to marketplace</Button></Link></div></main>;
  }
  if (!auction) return null;

  const ended = new Date(auction.endAt).getTime() <= Date.now() || auction.status !== 'open';

  return (
    <main className="min-h-screen bg-background py-8">
      <div className="mx-auto max-w-5xl space-y-6 px-4 sm:px-6 lg:px-8">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="mb-2 flex items-center gap-2">
              <Link href="/marketplace" className="text-sm text-muted-foreground hover:underline">Marketplace</Link>
              <span className="text-muted-foreground">/</span>
              <span className="text-sm text-muted-foreground">Auction</span>
            </div>
            <Text variant="h1" as="h1" className="mb-2">Carbon Credit Auction</Text>
            <Text variant="muted" as="p">Project {auction.projectId} · Seller {short(auction.seller)}</Text>
          </div>
          <Badge variant={auction.status === 'open' ? 'success' : auction.status === 'finalized' ? 'default' : 'secondary'}>
            {auction.status}
          </Badge>
        </div>

        {notice && <p className="rounded-md border border-green-200 bg-green-50 p-3 text-sm text-green-800">{notice}</p>}
        {error && <p className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700" role="alert">{error}</p>}

        <div className="grid gap-6 lg:grid-cols-3">
          <Card className="lg:col-span-2">
            <CardHeader><CardTitle>Auction</CardTitle></CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-2 gap-4 text-sm sm:grid-cols-4">
                <div><div className="text-muted-foreground">Quantity</div><div className="font-semibold">{auction.quantity} tons</div></div>
                <div><div className="text-muted-foreground">Reserve</div><div className="font-semibold">{money(auction.reservePrice)} / ton</div></div>
                <div><div className="text-muted-foreground">Leading bid</div><div className="font-semibold">{leader ? `${money(leader.pricePerCredit)} / ton` : 'No bids yet'}</div></div>
                <div><div className="text-muted-foreground">Ends</div><div className="font-semibold">{new Date(auction.endAt).toLocaleString()}</div></div>
              </div>

              <div className="rounded-lg border p-4">
                <div className="mb-3">
                  <Text variant="h4" as="h2">Place a bid</Text>
                  <Text variant="muted" as="p" className="text-sm">
                    Competitive bidding for the full lot. {leader ? `Current leader: ${money(leader.pricePerCredit)}/ton.` : `Reserve: ${money(auction.reservePrice)}/ton.`}
                  </Text>
                </div>
                <form onSubmit={placeBid} className="flex flex-col gap-3 sm:flex-row sm:items-end">
                  <label className="block flex-1 space-y-1">
                    <span className="text-sm font-medium">Your bid (USD / ton)</span>
                    <Input type="number" min={minNext} step="0.01" value={price} onChange={(e) => setPrice(e.target.value)} disabled={!canBid || busy === 'bid'} required />
                  </label>
                  <Button type="submit" disabled={!canBid || busy === 'bid'}>
                    {busy === 'bid' ? 'Placing...' : 'Place bid'}
                  </Button>
                </form>
                {!isConnected && <p className="mt-2 text-xs text-muted-foreground">Connect your wallet to bid.</p>}
                {isSeller && <p className="mt-2 text-xs text-muted-foreground">Sellers cannot bid on their own auction.</p>}
                {ended && auction.status === 'open' && <p className="mt-2 text-xs text-amber-700">Auction time has passed. Waiting for seller to finalize.</p>}
                {auction.status === 'finalized' && leader && <p className="mt-2 text-xs text-green-700">Winner: {short(leader.bidder)} at {money(leader.pricePerCredit)}/ton.</p>}
                {auction.status === 'finalized' && !leader && <p className="mt-2 text-xs text-muted-foreground">Auction finalized with no winning bid.</p>}
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle>Seller actions</CardTitle></CardHeader>
            <CardContent className="space-y-3">
              <p className="text-sm text-muted-foreground">After the auction ends, the seller finalizes to select the highest valid bid transparently.</p>
              <Button onClick={finalize} disabled={!canFinalize || busy === 'finalize'} className="w-full">
                {busy === 'finalize' ? 'Finalizing...' : 'Finalize auction'}
              </Button>
              {!isSeller && <p className="text-xs text-muted-foreground">Only the seller can finalize.</p>}
              {isSeller && !ended && <p className="text-xs text-muted-foreground">Finalize becomes available after the end time.</p>}
            </CardContent>
          </Card>
        </div>

        <Card>
          <CardHeader><CardTitle>Bid history</CardTitle></CardHeader>
          <CardContent>
            {auction.bids.length === 0 ? (
              <p className="text-sm text-muted-foreground">No bids yet. Be the first to bid.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b text-left text-muted-foreground">
                      <th className="py-2 pr-4 font-medium">Bidder</th>
                      <th className="py-2 pr-4 font-medium">Price / ton</th>
                      <th className="py-2 pr-4 font-medium">Total</th>
                      <th className="py-2 pr-4 font-medium">Placed</th>
                      <th className="py-2 pr-4 font-medium">Status</th>
                      <th className="py-2 font-medium">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {[...auction.bids].sort((a,b) => b.pricePerCredit - a.pricePerCredit || b.createdAt.localeCompare(a.createdAt)).map((bid) => {
                      const mine = !!address && bid.bidder === address;
                      const canRefund = mine && bid.status === 'refundable';
                      return (
                        <tr key={bid.id} className="border-b last:border-0">
                          <td className="py-2 pr-4 font-mono text-xs">{short(bid.bidder)}{mine ? ' (you)' : ''}</td>
                          <td className="py-2 pr-4">{money(bid.pricePerCredit)}</td>
                          <td className="py-2 pr-4">{money(bid.totalPrice)}</td>
                          <td className="py-2 pr-4">{new Date(bid.createdAt).toLocaleString()}</td>
                          <td className="py-2 pr-4">
                            <span className={`rounded px-2 py-0.5 text-xs ${
                              bid.status === 'leading' ? 'bg-green-100 text-green-800' :
                              bid.status === 'winner' ? 'bg-blue-100 text-blue-800' :
                              bid.status === 'refundable' ? 'bg-amber-100 text-amber-800' :
                              bid.status === 'refunded' ? 'bg-gray-100 text-gray-700' :
                              'bg-gray-100 text-gray-700'
                            }`}>{bid.status}</span>
                          </td>
                          <td className="py-2">
                            {canRefund ? (
                              <Button size="sm" variant="outline" onClick={() => withdrawRefund(bid.id)} disabled={busy === `refund:${bid.id}`}>
                                {busy === `refund:${bid.id}` ? '...' : 'Withdraw refund'}
                              </Button>
                            ) : <span className="text-xs text-muted-foreground">—</span>}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </main>
  );
}

