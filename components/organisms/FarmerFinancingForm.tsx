'use client';

import { useState } from 'react';
import { useWalletContext } from '@/contexts/WalletContext';
import { Sprout, Calculator, CheckCircle2, ArrowRight, ShieldCheck } from 'lucide-react';
import { Button } from '@/components/atoms/Button';
import { Text } from '@/components/atoms/Text';
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
  CardFooter,
} from '@/components/molecules/Card';
import { Badge } from '@/components/atoms/Badge';

export function FarmerFinancingForm() {
  const [requestedAmount, setRequestedAmount] = useState<number>(5000);
  const [projectedCredits, setProjectedCredits] = useState<number>(250);
  const [purpose, setPurpose] = useState('clearing');
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const { walletAddress } = useWalletContext();

  const handleApply = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setStatus(null);
    if (!walletAddress) {
      setError('Connect a verified Stellar wallet before applying.');
      return;
    }
    if (requestedAmount < 50 || requestedAmount > 5000) {
      setError('Amount must be between $50 and $5,000.');
      return;
    }
    setIsSubmitting(true);
    try {
      const response = await fetch('/api/farmer-financing', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          farmerId: walletAddress,
          farmerWalletAddress: walletAddress,
          projectId: 'current-project',
          purpose,
          amountUsd: requestedAmount,
          collateralizedCredits: projectedCredits,
        }),
      });
      const body = (await response.json()) as { error?: string; creditLine?: { id: string } };
      if (!response.ok) throw new Error(body.error ?? 'Unable to submit financing application');
      setStatus(
        `Application ${body.creditLine?.id ?? ''} submitted. Escrow setup is pending approval.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to submit financing application');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="grid gap-8 md:grid-cols-3">
      {/* Application Form */}
      <Card className="md:col-span-2">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-stellar-blue">
            <Sprout className="size-5" aria-hidden />
            Land Preparation Financing
          </CardTitle>
          <CardDescription>
            Apply for a 0% interest credit line to cover initial land preparation costs. Repayments
            are automatically deducted from your first carbon credit sales.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form id="financing-form" onSubmit={handleApply} className="space-y-6">
            <div className="space-y-4">
              <div>
                <label htmlFor="amount" className="block text-sm font-medium text-foreground mb-1">
                  Requested Amount (USD)
                </label>
                <input
                  type="number"
                  id="amount"
                  min="500"
                  max="50000"
                  value={requestedAmount}
                  onChange={(e) => setRequestedAmount(Number(e.target.value))}
                  className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  required
                />
              </div>

              <div>
                <label htmlFor="credits" className="block text-sm font-medium text-foreground mb-1">
                  Estimated First-Year Carbon Credits (Tonnes)
                </label>
                <input
                  type="number"
                  id="credits"
                  min="10"
                  value={projectedCredits}
                  onChange={(e) => setProjectedCredits(Number(e.target.value))}
                  className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  required
                />
              </div>

              <div>
                <label htmlFor="purpose" className="block text-sm font-medium text-foreground mb-1">
                  Primary Use of Funds
                </label>
                <select
                  id="purpose"
                  value={purpose}
                  onChange={(e) => setPurpose(e.target.value)}
                  className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <option value="clearing">Soil treatment and clearing</option>
                  <option value="seedlings">Sapling purchasing</option>
                  <option value="irrigation">Irrigation setup</option>
                  <option value="other">Labor costs</option>
                </select>
              </div>
            </div>
          </form>
        </CardContent>
        <CardFooter className="border-t pt-6 flex justify-end">
          <Button type="submit" form="financing-form" stellar="primary" className="gap-2">
            {isSubmitting ? 'Submitting…' : 'Submit Application'} <ArrowRight className="size-4" />
          </Button>
        </CardFooter>
        {status && (
          <p role="status" className="px-6 pb-6 text-sm text-stellar-green">
            {status}
          </p>
        )}
        {error && (
          <p role="alert" className="px-6 pb-6 text-sm text-destructive">
            {error}
          </p>
        )}
      </Card>

      {/* Terms Summary Sidebar */}
      <div className="space-y-6">
        <Card className="bg-stellar-blue/5 border-stellar-blue/20">
          <CardHeader>
            <CardTitle className="text-lg flex items-center gap-2 text-stellar-navy">
              <Calculator className="size-5" /> Repayment Terms
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex justify-between items-center pb-2 border-b">
              <Text variant="muted" className="text-sm">
                Principal Amount
              </Text>
              <Text variant="body" className="font-semibold">
                ${requestedAmount.toLocaleString()}
              </Text>
            </div>
            <div className="flex justify-between items-center pb-2 border-b">
              <Text variant="muted" className="text-sm">
                Interest Rate
              </Text>
              <Badge variant="success">0%</Badge>
            </div>
            <div className="flex justify-between items-center pb-2 border-b">
              <Text variant="muted" className="text-sm">
                Total Repayment
              </Text>
              <Text variant="body" className="font-bold text-stellar-blue">
                ${requestedAmount.toLocaleString()}
              </Text>
            </div>
            <div className="pt-2 space-y-2">
              <Text variant="small" className="flex items-start gap-2 text-muted-foreground">
                <CheckCircle2 className="size-4 text-stellar-green shrink-0 mt-0.5" />
                No upfront payments required.
              </Text>
              <Text variant="small" className="flex items-start gap-2 text-muted-foreground">
                <CheckCircle2 className="size-4 text-stellar-green shrink-0 mt-0.5" />
                Deducted automatically from your first {Math.ceil(requestedAmount / 20)} credit
                sales (assuming $20/credit average).
              </Text>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="pt-6">
            <div className="flex items-center gap-3">
              <ShieldCheck className="size-8 text-stellar-green" />
              <div>
                <p className="font-medium text-sm">Stellar Smart Contract</p>
                <p className="text-xs text-muted-foreground">
                  Funds are held in escrow and released securely on-chain.
                </p>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
