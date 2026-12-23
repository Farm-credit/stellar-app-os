'use client';

import { useState } from 'react';
import {
  Gift,
  Leaf,
  Star,
  TreePine,
  Users,
  Wallet,
} from 'lucide-react';
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from '@/components/molecules/Card';
import { Button } from '@/components/atoms/Button';
import { useWalletContext } from '@/contexts/WalletContext';
import { ImpactReportsTab } from './ImpactReportsTab';
import { MultiForestPortfolio } from './MultiForestPortfolio';

type Tab = 'overview' | 'portfolio' | 'rewards' | 'reports';
const rewards = [
  {
    id: 'tree',
    name: 'Sponsor one native tree',
    cost: 500,
    description: 'A verified native tree planted in a partner grove.',
    icon: TreePine,
  },
  {
    id: 'mug',
    name: 'Recycled fibre travel mug',
    cost: 1200,
    description: '10% partner discount from EarthKind Supply.',
    icon: Gift,
  },
  {
    id: 'seed',
    name: 'Native seed collection',
    cost: 800,
    description: 'A seasonal seed pack from a local cooperative.',
    icon: Leaf,
  },
];
function Rewards() {
  const [redeemed, setRedeemed] = useState<string | null>(null);
  return (
    <div className="space-y-6">
      <Card className="border-stellar-blue/20 bg-stellar-blue/5">
        <CardContent className="flex flex-col gap-4 p-6 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-sm font-medium text-muted-foreground">Available balance</p>
            <p className="text-4xl font-black text-stellar-blue">
              2,460 <span className="text-base font-medium">points</span>
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              Points expire after 2 years of inactivity · next expiry 18 Oct 2028
            </p>
          </div>
          <Gift className="h-12 w-12 text-stellar-blue" />
        </CardContent>
      </Card>
      <div className="grid gap-4 md:grid-cols-3">
        {rewards.map(({ id, name, cost, description, icon: Icon }) => (
          <Card key={id}>
            <CardContent className="flex h-full flex-col p-5">
              <Icon className="mb-4 h-7 w-7 text-stellar-green" />
              <h3 className="font-bold">{name}</h3>
              <p className="mt-2 flex-1 text-sm text-muted-foreground">{description}</p>
              <div className="mt-5 flex items-center justify-between">
                <span className="font-semibold">{cost.toLocaleString()} pts</span>
                <Button
                  size="sm"
                  disabled={redeemed === id || cost > 2460}
                  onClick={() => setRedeemed(id)}
                >
                  {redeemed === id ? 'Reserved' : 'Redeem'}
                </Button>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>
      <Card>
        <CardHeader>
          <CardTitle>How you earn points</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-3 text-sm sm:grid-cols-3">
          <p>
            <TreePine className="mb-2 h-5 w-5 text-stellar-green" />
            <strong>1 point</strong> per tree sponsored
          </p>
          <p>
            <Users className="mb-2 h-5 w-5 text-stellar-green" />
            <strong>250 points</strong> per friend referral
          </p>
          <p>
            <Star className="mb-2 h-5 w-5 text-stellar-green" />
            <strong>50 points</strong> for reviews and events
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
export function SponsorImpactHub({
  initialTab = 'overview',
  sponsorAddress,
}: {
  initialTab?: Tab;
  sponsorAddress?: string;
}) {
  const [tab, setTab] = useState<Tab>(initialTab);
  const { wallet, connect, isLoading } = useWalletContext();

  const resolvedSponsorAddress =
    sponsorAddress?.trim() || (wallet?.isConnected && wallet.publicKey ? wallet.publicKey : '');
  const isAuthenticated = Boolean(resolvedSponsorAddress);

  return (
    <div className="space-y-8">
      <div>
        <p className="text-sm font-semibold uppercase tracking-[0.2em] text-stellar-green">
          Sponsor centre
        </p>
        <h1 className="mt-2 text-4xl font-black tracking-tight">Your forest, in one view</h1>
        <p className="mt-2 max-w-2xl text-muted-foreground">
          Track verified impact, earn rewards, and stay close to every tree you sponsor.
        </p>
      </div>
      {!isAuthenticated ? (
        <Card className="border-dashed border-stellar-blue/30 bg-stellar-blue/5">
          <CardContent className="flex flex-col items-center justify-center px-6 py-12 text-center">
            <Wallet className="mb-4 h-12 w-12 text-stellar-blue" aria-hidden="true" />
            <h2 className="text-xl font-bold">Connect your wallet to view sponsor impact</h2>
            <p className="mt-2 max-w-md text-sm text-muted-foreground">
              Sign in or connect your Stellar wallet to access your verified trees, portfolio
              footprint, loyalty rewards, and annual impact reports.
            </p>
            <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
              <Button
                stellar="primary"
                disabled={isLoading}
                onClick={() => void connect('freighter')}
              >
                {isLoading ? 'Connecting…' : 'Connect Wallet'}
              </Button>
            </div>
          </CardContent>
        </Card>
      ) : (
        <>
          <div className="flex flex-wrap gap-2 border-b pb-2">
            <Button
              variant={tab === 'overview' ? 'default' : 'ghost'}
              onClick={() => setTab('overview')}
            >
              Overview
            </Button>
            <Button
              variant={tab === 'portfolio' ? 'default' : 'ghost'}
              onClick={() => setTab('portfolio')}
            >
              Portfolio
            </Button>
            <Button
              variant={tab === 'rewards' ? 'default' : 'ghost'}
              onClick={() => setTab('rewards')}
            >
              Rewards
            </Button>
            <Button
              variant={tab === 'reports' ? 'default' : 'ghost'}
              onClick={() => setTab('reports')}
            >
              Impact Reports
            </Button>
          </div>
          {tab === 'overview' || tab === 'portfolio' ? (
            <MultiForestPortfolio key={resolvedSponsorAddress} sponsorAddress={resolvedSponsorAddress} />
          ) : tab === 'reports' ? (
            <ImpactReportsTab sponsorAddress={resolvedSponsorAddress} />
          ) : (
            <Rewards />
          )}
        </>
      )}
    </div>
  );
}
