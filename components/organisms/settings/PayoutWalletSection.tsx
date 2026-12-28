'use client';

/**
 * Seller payout wallet configuration with multi-sig support (#2007).
 * Lets a project owner or cooperative verify their wallet, then add payout
 * addresses, set percentage splits, and optionally configure M-of-N
 * multi-sig signers and a threshold. The server re-validates against Horizon
 * before saving.
 */
import { useRef, useState } from 'react';
import { Button } from '@/components/atoms/Button';
import { useWalletContext } from '@/contexts/WalletContext';
import { authenticateFreighter } from '@/lib/auth/authenticateFreighter';
import {
  MAX_MULTISIG_SIGNERS,
  MAX_PAYOUT_DESTINATIONS,
  type PayoutConfiguration,
  type PayoutDestination,
  type PayoutSigner,
} from '@/lib/marketplace/payout-wallets/schema';

const API = '/api/seller/payout-wallet';

interface PayoutConfigResponse extends PayoutConfiguration {
  ownerWallet?: string;
  updatedAt?: string | null;
}

function totalPercentage(destinations: PayoutDestination[]): number {
  return destinations.reduce(
    (sum, entry) => sum + (Number.isFinite(entry.percentage) ? entry.percentage : 0),
    0
  );
}

export function PayoutWalletSection() {
  const { wallet } = useWalletContext();
  return (
    <section
      className="space-y-3 rounded-lg border p-4"
      aria-label="Seller payout wallet configuration"
    >
      <h3 className="font-medium text-foreground">Payout Wallet</h3>
      <p className="text-sm text-muted-foreground">
        Configure one or more Stellar addresses to receive marketplace sale proceeds, with
        percentage splits or M-of-N multi-sig protection.
      </p>
      {!wallet?.publicKey ? (
        <p className="text-sm">Connect your wallet to manage payout settings.</p>
      ) : wallet.type !== 'freighter' ? (
        <p className="text-sm">
          Use Freighter with this wallet address to verify ownership and manage payout settings.
        </p>
      ) : (
        <PayoutForm key={wallet.publicKey} walletAddress={wallet.publicKey} />
      )}
    </section>
  );
}

function PayoutForm({ walletAddress }: { walletAddress: string }) {
  const [token, setToken] = useState<string | null>(null);
  const [mode, setMode] = useState<PayoutConfiguration['mode']>('split');
  const [destinations, setDestinations] = useState<PayoutDestination[]>([
    { address: '', percentage: 100, label: '' },
  ]);
  const [threshold, setThreshold] = useState(2);
  const [signers, setSigners] = useState<PayoutSigner[]>([
    { key: '', weight: 1 },
    { key: '', weight: 1 },
  ]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [saved, setSaved] = useState(false);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const inFlight = useRef(false);

  const guard = async (work: () => Promise<void>) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError(null);
    setErrors([]);
    try {
      await work();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong. Please try again.');
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };

  const applyConfig = (config: PayoutConfigResponse | null) => {
    if (!config) return;
    setMode(config.mode);
    if (config.destinations?.length) {
      setDestinations(config.destinations.map((entry) => ({ ...entry, label: entry.label ?? '' })));
    }
    if (config.multisig) {
      setThreshold(config.multisig.threshold);
      setSigners(config.multisig.signers.map((signer) => ({ ...signer })));
    }
    setUpdatedAt(config.updatedAt ?? null);
  };

  const authenticate = () =>
    guard(async () => {
      const accessToken = await authenticateFreighter(walletAddress);
      const response = await fetch(API, {
        headers: { Authorization: `Bearer ${accessToken}` },
        cache: 'no-store',
      });
      if (!response.ok)
        throw new Error('Unable to load your payout configuration. Please try again.');
      applyConfig((await response.json()) as PayoutConfigResponse | null);
      setToken(accessToken);
    });

  const save = () =>
    guard(async () => {
      if (!token) return;
      setSaved(false);
      const config: PayoutConfiguration = {
        mode,
        destinations: destinations.map((entry) => ({
          address: entry.address.trim(),
          percentage: Number(entry.percentage),
          ...(entry.label?.trim() ? { label: entry.label.trim() } : {}),
        })),
        multisig:
          mode === 'multisig'
            ? {
                threshold: Number(threshold),
                signers: signers.map((signer) => ({
                  key: signer.key.trim(),
                  weight: Number(signer.weight),
                })),
              }
            : null,
      };
      const response = await fetch(API, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify(config),
      });
      if (response.status === 401) {
        setToken(null);
        throw new Error('Your session expired. Verify your wallet again.');
      }
      const body = (await response.json().catch(() => ({}))) as
        PayoutConfigResponse | { error?: string; errors?: string[] };
      if (!response.ok) {
        if ('errors' in body && Array.isArray(body.errors) && body.errors.length > 0) {
          setErrors(body.errors);
        }
        throw new Error(
          ('error' in body && body.error) || 'Your payout configuration was not saved.'
        );
      }
      applyConfig(body as PayoutConfigResponse);
      setSaved(true);
    });

  if (!token) {
    return (
      <div className="space-y-2">
        <Button disabled={busy} onClick={() => void authenticate()}>
          {busy ? 'Verifying...' : 'Verify wallet to manage payout settings'}
        </Button>
        {error ? (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        ) : null}
      </div>
    );
  }

  const total = totalPercentage(destinations);

  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <fieldset disabled={busy} className="space-y-4">
        <div className="space-y-1">
          <span className="text-sm font-medium">Payout mode</span>
          <div className="flex gap-4">
            <label className="flex items-center gap-2 text-sm">
              <input
                type="radio"
                name="payout-mode"
                checked={mode === 'split'}
                onChange={() => setMode('split')}
              />
              Percentage split
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="radio"
                name="payout-mode"
                checked={mode === 'multisig'}
                onChange={() => setMode('multisig')}
              />
              Multi-sig (M-of-N)
            </label>
          </div>
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-sm font-medium">Payout addresses</span>
            <span className="text-xs text-muted-foreground">
              Total: {Number(total.toFixed(2))}%
            </span>
          </div>
          {destinations.map((destination, index) => (
            <div key={index} className="flex flex-col gap-2 sm:flex-row">
              <label className="sr-only" htmlFor={`payout-address-${index}`}>
                Stellar address {index + 1}
              </label>
              <input
                id={`payout-address-${index}`}
                type="text"
                placeholder="G..."
                required
                value={destination.address}
                onChange={(event) => {
                  const next = [...destinations];
                  next[index] = { ...destination, address: event.target.value };
                  setDestinations(next);
                  setSaved(false);
                }}
                className="block w-full flex-1 rounded-md border bg-background px-3 py-2 text-sm"
              />
              <label className="sr-only" htmlFor={`payout-percentage-${index}`}>
                Percentage {index + 1}
              </label>
              <input
                id={`payout-percentage-${index}`}
                type="number"
                min={0}
                max={100}
                step="0.01"
                required
                value={destination.percentage}
                onChange={(event) => {
                  const next = [...destinations];
                  next[index] = { ...destination, percentage: Number(event.target.value) };
                  setDestinations(next);
                  setSaved(false);
                }}
                className="block w-24 rounded-md border bg-background px-3 py-2 text-sm"
              />
              {destinations.length > 1 ? (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    setDestinations(destinations.filter((_, i) => i !== index));
                    setSaved(false);
                  }}
                >
                  Remove
                </Button>
              ) : null}
            </div>
          ))}
          {destinations.length < MAX_PAYOUT_DESTINATIONS ? (
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setDestinations([...destinations, { address: '', percentage: 0, label: '' }]);
                setSaved(false);
              }}
            >
              Add address
            </Button>
          ) : null}
        </div>

        {mode === 'multisig' ? (
          <div className="space-y-2">
            <span className="text-sm font-medium">Multi-sig signers</span>
            <label className="block space-y-1">
              <span className="text-xs text-muted-foreground">Required signatures (threshold)</span>
              <input
                type="number"
                min={1}
                max={255}
                required
                value={threshold}
                onChange={(event) => {
                  setThreshold(Number(event.target.value));
                  setSaved(false);
                }}
                className="block w-24 rounded-md border bg-background px-3 py-2 text-sm"
              />
            </label>
            {signers.map((signer, index) => (
              <div key={index} className="flex flex-col gap-2 sm:flex-row">
                <label className="sr-only" htmlFor={`signer-key-${index}`}>
                  Signer {index + 1} public key
                </label>
                <input
                  id={`signer-key-${index}`}
                  type="text"
                  placeholder="G... signer key"
                  required
                  value={signer.key}
                  onChange={(event) => {
                    const next = [...signers];
                    next[index] = { ...signer, key: event.target.value };
                    setSigners(next);
                    setSaved(false);
                  }}
                  className="block w-full flex-1 rounded-md border bg-background px-3 py-2 text-sm"
                />
                <label className="sr-only" htmlFor={`signer-weight-${index}`}>
                  Signer {index + 1} weight
                </label>
                <input
                  id={`signer-weight-${index}`}
                  type="number"
                  min={1}
                  max={255}
                  required
                  value={signer.weight}
                  onChange={(event) => {
                    const next = [...signers];
                    next[index] = { ...signer, weight: Number(event.target.value) };
                    setSigners(next);
                    setSaved(false);
                  }}
                  className="block w-24 rounded-md border bg-background px-3 py-2 text-sm"
                />
                {signers.length > 2 ? (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                      setSigners(signers.filter((_, i) => i !== index));
                      setSaved(false);
                    }}
                  >
                    Remove
                  </Button>
                ) : null}
              </div>
            ))}
            {signers.length < MAX_MULTISIG_SIGNERS ? (
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setSigners([...signers, { key: '', weight: 1 }]);
                  setSaved(false);
                }}
              >
                Add signer
              </Button>
            ) : null}
          </div>
        ) : null}

        <Button type="submit">{busy ? 'Saving...' : 'Save payout configuration'}</Button>
      </fieldset>

      {saved ? (
        <p role="status" className="text-sm text-muted-foreground">
          Payout configuration saved{updatedAt ? ` at ${new Date(updatedAt).toLocaleString()}` : ''}
          .
        </p>
      ) : null}
      {errors.length > 0 ? (
        <ul role="alert" className="list-disc pl-5 text-sm text-destructive">
          {errors.map((message) => (
            <li key={message}>{message}</li>
          ))}
        </ul>
      ) : null}
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
    </form>
  );
}

PayoutWalletSection.displayName = 'PayoutWalletSection';
