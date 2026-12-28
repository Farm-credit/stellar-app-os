/** @jsxImportSource react */
import * as React from 'react';
import { Badge } from '@/components/ui/badge'; // assume existing UI library
import { Button } from '@/components/atoms/Button';
import { useToast } from '@/components/ui/use-toast';
import { dequeueXdr, getQueue } from '@/lib/offlineQueue';

interface PendingBroadcastBadgeProps {
  /** Optional XDR to pre‑populate the queue with when the component mounts. */
  initialXdr?: string;
}

/**
 * A badge that appears when there are XDRs waiting to be broadcast.
 * It shows the number of pending items and provides Retry/Cancel actions.
 */
export function PendingBroadcastBadge({ initialXdr }: PendingBroadcastBadgeProps = {}) {
  const { toast } = useToast();
  const [showing, setShowing] = React.useState<boolean>(false);

  // Initialise queue on mount
  React.useEffect(() => {
    if (initialXdr) {
      enqueueXdr(initialXdr).catch((err) =>
        toast({
          title: 'Queue error',
          description: `Failed to queue XDR: ${err}`,
          variant: 'destructive',
        })
      );
    }
  }, [initialXdr, toast]);

  const count = React.useMemo(() => {
    return getQueue().then((qd) => qd.length).catch(() => 0);
  }, []);

  const handleRetry = async () => {
    const xdr = await dequeueXdr();
    if (!xdr) {
      setShowing(false);
      toast({
        title: 'No pending transactions',
        description: 'The queue is empty – all XDRs have been broadcast.',
      });
      return;
    }
    // TODO: actually broadcast the XDR via Horizon/Soroban
    toast({
      title: 'Broadcasting XDR',
      description: 'Attempting to broadcast the queued transaction...',
    });
    // For now just re‑enqueue to simulate retry logic
    await enqueueXdr(xdr);
  };

  const handleCancel = async () => {
    await clearQueue();
    setShowing(false);
    toast({
      title: 'Queue cleared',
      description: 'All pending XDRs have been cancelled.',
    });
  };

  if (count === 0 && !showing) {
    return null; // no pending items, nothing to show
  }

  return (
    <Badge
      variant="secondary"
      className="flex items-center gap-2"
      aria-live="polite"
    >
      <span className="align-middle">Pending Broadcast</span>
      <span className="align-middle">{count} {count === 1 ? 'XDR' : 'XDRs'}</span>
      <Button
        variant="ghost"
        size="icon"
        aria-label="Cancel pending broadcasts"
        onClick={handleCancel}
        className="p-0"
      >
        <svg
          className="h-4 w-4"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={2}
        >
          <path d="M18 6L6 18M6 6l12 12" />
        </svg>
      </Button>
      <Button
        variant="primary"
        size="sm"
        onClick={handleRetry}
        disabled={count === 0}
      >
        Retry
      </Button>
    </Badge>
  );
}
