'use client';

import { useEffect } from 'react';

interface PlantingEventsErrorProps {
  error: Error & { digest?: string };
  reset: () => void;
}

export default function PlantingEventsError({ error, reset }: PlantingEventsErrorProps) {
  useEffect(() => {
    console.error('[PlantingEvents] Unexpected error:', error);
  }, [error]);

  return (
    <main className="mx-auto flex min-h-[60vh] max-w-lg flex-col items-center justify-center px-4 py-16 text-center">
      <h1 className="text-2xl font-semibold text-foreground">Unable to load planting events</h1>
      <p className="mt-2 text-sm text-muted-foreground">
        Something went wrong while loading community planting events, attendance passes, or tree
        tags. Your data is safe; please try again.
      </p>
      {error.digest && (
        <p className="mt-2 text-xs text-muted-foreground">Reference: {error.digest}</p>
      )}
      <button
        type="button"
        onClick={reset}
        className="mt-6 min-h-[44px] rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-medium text-white hover:bg-emerald-700"
      >
        Try again
      </button>
    </main>
  );
}
