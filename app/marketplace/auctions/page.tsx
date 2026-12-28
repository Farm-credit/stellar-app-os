'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/molecules/Card';
import { Button } from '@/components/atoms/Button';
import { Badge } from '@/components/atoms/Badge';
import { Text } from '@/components/atoms/Text';

type Auction = {
  id: string;
  seller: string;
  projectId: string;
  quantity: number;
  reservePrice: number;
  endAt: string;
  status: 'open' | 'ended' | 'finalized' | 'cancelled';
  leadingBidId: string | null;
  bids: { id: string; pricePerCredit: number }[];
};

function money(n: number) {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(n);
}

export default function AuctionsPage() {
  const [auctions, setAuctions] = useState<Auction[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      try {
        const res = await fetch('/api/marketplace/auctions', { cache: 'no-store' });
        const body = await res.json();
        if (!res.ok) throw new Error(body.error || 'Failed to load auctions');
        setAuctions((body.auctions as Auction[]) ?? []);
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Failed to load auctions');
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  return (
    <main className="min-h-screen bg-background py-8">
      <div className="mx-auto max-w-6xl space-y-6 px-4 sm:px-6 lg:px-8">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <Text variant="h1" as="h1" className="mb-2">Carbon Credit Auctions</Text>
            <Text variant="muted" as="p">
              Competitive bidding for carbon credits. Transparent price discovery — highest valid bid wins.
            </Text>
          </div>
          <div className="flex gap-2">
            <Link href="/marketplace"><Button variant="outline" size="sm">Marketplace</Button></Link>
            <Link href="/marketplace/auctions/new"><Button size="sm">Create auction</Button></Link>
          </div>
        </div>

        {loading && <p className="text-sm text-muted-foreground">Loading auctions...</p>}
        {error && <p className="text-sm text-red-600" role="alert">{error}</p>}

        {!loading && !error && auctions.length === 0 && (
          <Card>
            <CardContent className="py-10 text-center">
              <p className="mb-4 text-muted-foreground">No auctions yet.</p>
              <Link href="/marketplace/auctions/new"><Button>Create the first auction</Button></Link>
            </CardContent>
          </Card>
        )}

        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {auctions.map((a) => {
            const leader = a.bids.find((b) => b.id === a.leadingBidId);
            return (
              <Link key={a.id} href={`/marketplace/auctions/${a.id}`} className="block">
                <Card className="h-full transition-shadow hover:shadow-md">
                  <CardHeader className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <CardTitle className="text-base">Project {a.projectId}</CardTitle>
                      <Badge variant={a.status === 'open' ? 'success' : a.status === 'finalized' ? 'default' : 'secondary'}>
                        {a.status}
                      </Badge>
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-2 text-sm">
                    <div className="flex justify-between"><span className="text-muted-foreground">Quantity</span><span>{a.quantity} tons</span></div>
                    <div className="flex justify-between"><span className="text-muted-foreground">Reserve</span><span>{money(a.reservePrice)}/ton</span></div>
                    <div className="flex justify-between"><span className="text-muted-foreground">Leading bid</span><span>{leader ? `${money(leader.pricePerCredit)}/ton` : 'No bids'}</span></div>
                    <div className="flex justify-between"><span className="text-muted-foreground">Ends</span><span>{new Date(a.endAt).toLocaleString()}</span></div>
                  </CardContent>
                </Card>
              </Link>
            );
          })}
        </div>
      </div>
    </main>
  );
}
