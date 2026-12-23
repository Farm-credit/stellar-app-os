'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/molecules/Card';
import { Button } from '@/components/atoms/Button';
import { Input } from '@/components/atoms/Input';
import { Text } from '@/components/atoms/Text';
import { useWallet } from '@/hooks/useWallet';

export default function NewAuctionPage() {
  const router = useRouter();
  const { wallet } = useWallet();
  const isConnected = !!wallet?.isConnected;
  const address = wallet?.publicKey ?? null;
  const [projectId, setProjectId] = useState('');
  const [quantity, setQuantity] = useState('100');
  const [reservePrice, setReservePrice] = useState('10');
  const [endAt, setEndAt] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const minEnd = useMemo(() => {
    const d = new Date(Date.now() + 60 * 60 * 1000);
    return d.toISOString().slice(0, 16);
  }, []);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!isConnected || !address) {
      setError('Connect your wallet to create an auction.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await fetch('/api/marketplace/auctions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-wallet-address': address },
        body: JSON.stringify({
          projectId,
          quantity: Number(quantity),
          reservePrice: Number(reservePrice),
          endAt: new Date(endAt).toISOString(),
        }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || 'Failed to create auction');
      router.push(`/marketplace/auctions/${body.auction.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create auction');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="min-h-screen bg-background py-8">
      <div className="mx-auto max-w-2xl px-4 sm:px-6 lg:px-8">
        <div className="mb-6 flex items-center justify-between gap-4">
          <div>
            <Text variant="h1" as="h1" className="mb-2">Create Auction</Text>
            <Text variant="muted" as="p">
              List carbon credits for competitive bidding. The highest valid bid wins when the auction closes.
            </Text>
          </div>
          <Link href="/marketplace/auctions"><Button variant="outline" size="sm">Back</Button></Link>
        </div>

        <Card>
          <CardHeader>
            <CardTitle>Auction details</CardTitle>
          </CardHeader>
          <CardContent>
            <form onSubmit={onSubmit} className="space-y-4">
              <label className="block space-y-1">
                <span className="text-sm font-medium">Project / credit ID</span>
                <Input value={projectId} onChange={(e) => setProjectId(e.target.value)} required maxLength={200} placeholder="project-123" />
              </label>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <label className="block space-y-1">
                  <span className="text-sm font-medium">Quantity (tons CO2)</span>
                  <Input type="number" min="1" step="1" value={quantity} onChange={(e) => setQuantity(e.target.value)} required />
                </label>
                <label className="block space-y-1">
                  <span className="text-sm font-medium">Reserve price (USD / ton)</span>
                  <Input type="number" min="0.01" step="0.01" value={reservePrice} onChange={(e) => setReservePrice(e.target.value)} required />
                </label>
              </div>
              <label className="block space-y-1">
                <span className="text-sm font-medium">Ends at</span>
                <Input type="datetime-local" min={minEnd} value={endAt} onChange={(e) => setEndAt(e.target.value)} required />
                <span className="block text-xs text-muted-foreground">Bids are accepted until this time. The seller finalizes after close.</span>
              </label>

              {error && <p className="text-sm text-red-600" role="alert">{error}</p>}

              <div className="flex items-center gap-3">
                <Button type="submit" disabled={submitting || !isConnected}>
                  {submitting ? 'Creating...' : 'Create auction'}
                </Button>
                {!isConnected && <span className="text-xs text-muted-foreground">Wallet connection required.</span>}
              </div>
            </form>
          </CardContent>
        </Card>
      </div>
    </main>
  );
}
