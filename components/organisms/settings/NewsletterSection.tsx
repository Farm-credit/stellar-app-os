'use client';

/**
 * Opt in/out of the monthly forest health newsletter (#1703). The choice is
 * stored server-side against the verified wallet, which is what the sending
 * worker reads; the in-app notification toggle is kept in step.
 */
import { useRef, useState } from 'react';
import { Button } from '@/components/atoms/Button';
import { useWalletContext } from '@/contexts/WalletContext';
import { useNotification } from '@/contexts/NotificationContext';
import { authenticateFreighter } from '@/lib/auth/authenticateFreighter';
import {
  DEFAULT_NEWSLETTER_PREFERENCES,
  type NewsletterPreferences,
} from '@/lib/newsletter/forest-health/schema';

const API = '/api/sponsor/newsletter-preferences';

const DESCRIPTION =
  'A curated monthly email with platform news, featured reforestation stories, species spotlights, conservation tips, and a personalised section with updates on your own trees.';

export function NewsletterSection() {
  const { wallet } = useWalletContext();
  return (
    <section
      className="space-y-3 rounded-lg border p-4"
      aria-label="Monthly forest health newsletter"
    >
      <h3 className="font-medium text-foreground">Monthly Forest Health Newsletter</h3>
      <p className="text-sm text-muted-foreground">{DESCRIPTION}</p>
      {!wallet?.publicKey ? (
        <p className="text-sm">Connect your wallet to manage your newsletter subscription.</p>
      ) : wallet.type !== 'freighter' ? (
        <p className="text-sm">
          Use Freighter with this wallet address to verify ownership and manage your newsletter
          subscription.
        </p>
      ) : (
        <NewsletterForm key={wallet.publicKey} walletAddress={wallet.publicKey} />
      )}
    </section>
  );
}

function NewsletterForm({ walletAddress }: { walletAddress: string }) {
  const { setNewsletterOptIn } = useNotification();
  const [token, setToken] = useState<string | null>(null);
  const [preferences, setPreferences] = useState<NewsletterPreferences>({
    ...DEFAULT_NEWSLETTER_PREFERENCES,
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const inFlight = useRef(false);

  const guard = async (work: () => Promise<void>) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong. Please try again.');
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };

  const authenticate = () =>
    guard(async () => {
      const accessToken = await authenticateFreighter(walletAddress);
      const response = await fetch(API, {
        headers: { Authorization: `Bearer ${accessToken}` },
        cache: 'no-store',
      });
      if (!response.ok) throw new Error('Unable to load your subscription. Please try again.');
      setPreferences((await response.json()) as NewsletterPreferences);
      setToken(accessToken);
    });

  const save = () =>
    guard(async () => {
      if (!token) return;
      setSaved(false);
      const response = await fetch(API, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ ...preferences, email: preferences.email.trim() }),
      });
      if (response.status === 401) {
        setToken(null);
        throw new Error('Your session expired. Verify your wallet again.');
      }
      const body = (await response.json().catch(() => ({}))) as
        NewsletterPreferences | { error?: string };
      if (!response.ok) {
        throw new Error(('error' in body && body.error) || 'Your choice was not saved.');
      }
      const next = body as NewsletterPreferences;
      setPreferences(next);
      setNewsletterOptIn(next.optedIn);
      setSaved(true);
    });

  if (!token) {
    return (
      <div className="space-y-2">
        <Button disabled={busy} onClick={() => void authenticate()}>
          {busy ? 'Verifying...' : 'Verify wallet to manage subscription'}
        </Button>
        {error ? (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        ) : null}
      </div>
    );
  }

  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <fieldset disabled={busy} className="space-y-4">
        <label className="flex items-center gap-3 text-sm">
          <input
            type="checkbox"
            role="switch"
            aria-label="Opt in to the monthly forest health newsletter"
            checked={preferences.optedIn}
            onChange={(event) => {
              setPreferences({ ...preferences, optedIn: event.target.checked });
              setSaved(false);
            }}
            className="h-5 w-5 accent-primary"
          />
          {preferences.optedIn ? 'Subscribed' : 'Not subscribed'}
        </label>
        <label className="block space-y-1">
          <span className="text-sm font-medium">Email address</span>
          <input
            type="email"
            autoComplete="email"
            maxLength={254}
            required={preferences.optedIn}
            value={preferences.email}
            onChange={(event) => {
              setPreferences({ ...preferences, email: event.target.value });
              setSaved(false);
            }}
            className="block w-full rounded-md border bg-background px-3 py-2 text-sm"
          />
        </label>
        <Button type="submit">{busy ? 'Saving...' : 'Save subscription'}</Button>
      </fieldset>
      {saved ? (
        <p role="status" className="text-sm text-muted-foreground">
          {preferences.optedIn
            ? `Subscribed. The next edition goes to ${preferences.email}.`
            : 'Unsubscribed. You will not receive the newsletter.'}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
    </form>
  );
}
