'use client';

import { useCallback, useEffect, useState } from 'react';
import { Text } from '@/components/atoms/Text';
import { Button } from '@/components/atoms/Button';
import { Badge } from '@/components/atoms/Badge';
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
} from '@/components/molecules/Card';
import {
  listQueuedTransactions,
  broadcastQueuedTransaction,
  cancelQueuedTransaction,
  flushQueuedTransactions,
  type QueuedTransaction,
} from '@/lib/stellar/transaction';
import type { QueuedTransactionStatus } from '@/lib/stellar/offline-transaction-queue';

const STATUS_LABEL: Record<QueuedTransactionStatus, string> = {
  pending: 'Pending Broadcast',
  broadcasting: 'Broadcasting…',
  failed: 'Failed',
  needs_resign: 'Re-sign Required',
  broadcast: 'Broadcast',
};

const STATUS_VARIANT: Record<
  QueuedTransactionStatus,
  'default' | 'secondary' | 'destructive' | 'success' | 'outline'
> = {
  pending: 'default',
  broadcasting: 'secondary',
  failed: 'destructive',
  needs_resign: 'destructive',
  broadcast: 'success',
};

export default function OfflinePage() {
  const [queue, setQueue] = useState<QueuedTransaction[]>([]);
  const [isOnline, setIsOnline] = useState(true);
  const [isFlushing, setIsFlushing] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const items = await listQueuedTransactions();
      setQueue(items);
    } catch (err) {
      console.error('Failed to load offline transaction queue:', err);
    }
  }, []);

  const flushPending = useCallback(async () => {
    setIsFlushing(true);
    try {
      await flushQueuedTransactions();
    } finally {
      await refresh();
      setIsFlushing(false);
    }
  }, [refresh]);

  useEffect(() => {
    refresh();
    const handleOnline = () => {
      setIsOnline(true);
      void flushPending();
    };
    const handleOffline = () => setIsOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    setIsOnline(typeof navigator !== 'undefined' ? navigator.onLine : true);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flushPending]);

  const handleRetry = useCallback(
    async (id: string) => {
      await broadcastQueuedTransaction(id);
      await refresh();
    },
    [refresh]
  );

  const handleCancel = useCallback(
    async (id: string) => {
      await cancelQueuedTransaction(id);
      await refresh();
    },
    [refresh]
  );

  const pending = queue.filter((t) => t.status === 'pending' || t.status === 'failed');

  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-8 p-8 bg-stellar-navy">
      <Card className="w-full max-w-md">
        <CardHeader className="text-center">
          <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-stellar-blue/10">
            <svg
              className="h-8 w-8 text-stellar-blue"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
              xmlns="http://www.w3.org/2000/svg"
              aria-hidden="true"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M18.364 5.636a9 9 0 010 12.728m0 0l-2.829-2.829m2.829 2.829L21 21M15.536 8.464a5 5 0 010 7.072m0 0l-2.829-2.829m-4.243 2.829a4.978 4.978 0 01-1.414-2.83m-1.414 5.658a9 9 0 01-2.167-9.238m7.824 2.167a1 1 0 111.414 1.414m-1.414-1.414L3 3m8.293 8.293l1.414 1.414"
              />
            </svg>
          </div>
          <CardTitle>You&apos;re Offline</CardTitle>
          <CardDescription>
            No internet connection detected. Some features may be limited.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <Text variant="muted" className="text-sm text-center">
            FarmCredit works offline with cached data. Connect to the internet to access the latest
            information and perform transactions.
          </Text>
          <Button
            variant="default"
            size="lg"
            className="w-full"
            onClick={() => window.location.reload()}
          >
            Try Again
          </Button>
          <Button
            variant="outline"
            size="lg"
            className="w-full"
            onClick={() => (window.location.href = '/')}
          >
            Go to Home
          </Button>
        </CardContent>
      </Card>

      {queue.length > 0 && (
        <Card className="w-full max-w-md">
          <CardHeader>
            <CardTitle className="text-base">Queued Transactions</CardTitle>
            <CardDescription>
              Signed Stellar transactions are stored locally and broadcast when you reconnect.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            {pending.length > 0 && isOnline && (
              <Button
                variant="default"
                size="sm"
                className="w-full"
                onClick={flushPending}
                disabled={isFlushing}
              >
                {isFlushing ? 'Broadcasting…' : `Broadcast ${pending.length} pending`}
              </Button>
            )}
            {queue.map((tx) => (
              <div key={tx.id} className="flex flex-col gap-2 rounded-lg border border-border p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-xs font-mono text-muted-foreground">
                    {tx.description || tx.signedXdr.slice(0, 32)}…
                  </span>
                  <Badge variant={STATUS_VARIANT[tx.status]}>{STATUS_LABEL[tx.status]}</Badge>
                </div>
                <div className="text-xs text-muted-foreground">
                  Source: <span className="font-mono">{tx.sourcePublicKey.slice(0, 12)}…</span>
                </div>
                {tx.error && (
                  <div className="text-xs text-destructive" title={tx.error}>
                    {tx.error}
                  </div>
                )}
                {tx.status === 'needs_resign' && (
                  <div className="text-xs text-amber-500">
                    Sequence number expired. Re-sign the transaction before retrying.
                  </div>
                )}
                <div className="flex gap-2">
                  {(tx.status === 'failed' || tx.status === 'pending') && (
                    <Button size="sm" variant="default" onClick={() => handleRetry(tx.id)}>
                      Retry
                    </Button>
                  )}
                  {tx.status === 'needs_resign' && (
                    <Button
                      size="sm"
                      variant="default"
                      onClick={() => handleRetry(tx.id)}
                      title="Re-sign with your wallet, then retry"
                    >
                      Re-sign &amp; Retry
                    </Button>
                  )}
                  {tx.status !== 'broadcast' && (
                    <Button size="sm" variant="outline" onClick={() => handleCancel(tx.id)}>
                      Cancel
                    </Button>
                  )}
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
