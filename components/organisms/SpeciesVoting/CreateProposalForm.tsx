'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { useWalletContext } from '@/contexts/WalletContext';
import { buildProposeSpeciesTransaction } from '@/lib/stellar/species-voting';
import { submitTransaction } from '@/lib/stellar/transaction';
import { Loader2, Info, CheckCircle2 } from 'lucide-react';

export function CreateProposalForm() {
  const { wallet, signTransaction } = useWalletContext();
  const [formData, setFormData] = useState({
    slug: '',
    name: '',
    co2KgPerYear: '',
    maturityYears: '',
    description: '',
  });
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [txHash, setTxHash] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setTxHash(null);
    setIsSubmitting(true);

    try {
      if (!wallet?.publicKey) {
        throw new Error('Connect your wallet before submitting a proposal.');
      }

      // Validate inputs
      if (!formData.slug || !formData.name || !formData.co2KgPerYear || !formData.maturityYears) {
        throw new Error('All fields are required');
      }

      const co2Float = parseFloat(formData.co2KgPerYear);
      const co2ScaledInt = Number.isFinite(co2Float) ? Math.round(co2Float * 100) : 0;
      const maturity_years = parseInt(formData.maturityYears, 10);

      if (!Number.isFinite(co2Float) || co2ScaledInt <= 0) {
        throw new Error('CO₂ sequestration must be positive');
      }

      if (!Number.isFinite(maturity_years) || maturity_years <= 0) {
        throw new Error('Maturity years must be greater than 0');
      }

      const co2_scaled = BigInt(co2ScaledInt);

      const { transactionXdr, networkPassphrase } = await buildProposeSpeciesTransaction(
        wallet.publicKey,
        formData.slug.trim(),
        formData.name.trim(),
        co2_scaled,
        maturity_years,
        wallet.network
      );

      let signedXdr: string;
      try {
        signedXdr = await signTransaction(transactionXdr, networkPassphrase);
      } catch (signErr) {
        const msg = signErr instanceof Error ? signErr.message : 'Wallet signing failed';
        const isRejection =
          msg.toLowerCase().includes('reject') || msg.toLowerCase().includes('cancel');
        throw new Error(
          isRejection
            ? 'Transaction cancelled. Your proposal was not submitted.'
            : `Wallet signing failed: ${msg}`
        );
      }

      let submittedHash: string;
      try {
        submittedHash = await submitTransaction(signedXdr, wallet.network);
      } catch (submitErr) {
        const msg = submitErr instanceof Error ? submitErr.message : 'Horizon submission failed';
        throw new Error(`Horizon submission failed: ${msg}`);
      }

      setTxHash(submittedHash);

      // Reset form only after Horizon confirms
      setFormData({
        slug: '',
        name: '',
        co2KgPerYear: '',
        maturityYears: '',
        description: '',
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to submit proposal');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <Alert>
        <Info className="h-4 w-4" />
        <AlertDescription>
          Proposals require community approval. Your TREE token holdings determine your voting
          power. Ensure CO₂ data is sourced from FAO/IPCC Tier-1 methodologies.
        </AlertDescription>
      </Alert>

      <div className="space-y-2">
        <Label htmlFor="slug">Species Slug</Label>
        <Input
          id="slug"
          placeholder="e.g., mahogany"
          value={formData.slug}
          onChange={(e) => setFormData({ ...formData, slug: e.target.value.toLowerCase() })}
          required
        />
        <p className="text-xs text-muted-foreground">Short identifier (lowercase, no spaces)</p>
      </div>

      <div className="space-y-2">
        <Label htmlFor="name">Species Name</Label>
        <Input
          id="name"
          placeholder="e.g., Mahogany"
          value={formData.name}
          onChange={(e) => setFormData({ ...formData, name: e.target.value })}
          required
        />
      </div>

      <div className="grid grid-cols-2 gap-4">
        <div className="space-y-2">
          <Label htmlFor="co2">CO₂ Sequestration (kg/year)</Label>
          <Input
            id="co2"
            type="number"
            step="0.01"
            placeholder="e.g., 25.00"
            value={formData.co2KgPerYear}
            onChange={(e) => setFormData({ ...formData, co2KgPerYear: e.target.value })}
            required
          />
          <p className="text-xs text-muted-foreground">Based on FAO/IPCC Tier-1 data</p>
        </div>

        <div className="space-y-2">
          <Label htmlFor="maturity">Maturity (years)</Label>
          <Input
            id="maturity"
            type="number"
            placeholder="e.g., 25"
            value={formData.maturityYears}
            onChange={(e) => setFormData({ ...formData, maturityYears: e.target.value })}
            required
          />
          <p className="text-xs text-muted-foreground">Years to biomass maturity</p>
        </div>
      </div>

      <div className="space-y-2">
        <Label htmlFor="description">Description (Optional)</Label>
        <Textarea
          id="description"
          placeholder="Additional context about this species..."
          value={formData.description}
          onChange={(e) => setFormData({ ...formData, description: e.target.value })}
          rows={3}
        />
      </div>

      {txHash && (
        <Alert className="border-green-500/30 bg-green-500/10">
          <CheckCircle2 className="h-4 w-4 text-green-400" />
          <AlertDescription className="text-green-300">
            Proposal submitted! Transaction hash: <span className="font-mono">{txHash}</span>
          </AlertDescription>
        </Alert>
      )}

      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      <Button type="submit" disabled={isSubmitting} className="w-full">
        {isSubmitting ? (
          <>
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            Submitting...
          </>
        ) : (
          'Submit Proposal'
        )}
      </Button>
    </form>
  );
}
