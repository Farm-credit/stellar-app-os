'use client';

import { useCallback, useEffect, useState, type JSX } from 'react';
import { BulkPurchaseForm } from '@/components/organisms/BulkPurchaseForm/BulkPurchaseForm';
import { Button } from '@/components/atoms/Button';
import { Text } from '@/components/atoms/Text';
import { fetchCarbonProjects } from '@/lib/api/carbonProjects';
import type { CarbonProject } from '@/lib/types/carbon';

export function BulkPurchaseClient(): JSX.Element {
  const [projects, setProjects] = useState<CarbonProject[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadProjects = useCallback(async (signal?: AbortSignal): Promise<void> => {
    setIsLoading(true);
    setError(null);
    try {
      setProjects(await fetchCarbonProjects({ signal }));
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') return;
      setError(err instanceof Error ? err.message : 'Failed to load carbon projects');
      setProjects([]);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void loadProjects(controller.signal);
    return () => controller.abort();
  }, [loadProjects]);

  const refreshInventory = useCallback(async (): Promise<void> => {
    try {
      setProjects(await fetchCarbonProjects());
    } catch (err) {
      console.warn('Failed to refresh carbon project inventory', err);
    }
  }, []);

  if (isLoading) {
    return (
      <div role="status" aria-live="polite" className="py-12 text-center text-gray-500">
        Loading carbon projects...
      </div>
    );
  }

  if (error) {
    return (
      <div role="alert" className="py-12 text-center text-red-600">
        <Text variant="muted" as="p" className="mb-4">
          {error}
        </Text>
        <Button stellar="secondary" size="md" onClick={() => void loadProjects()}>
          Retry
        </Button>
      </div>
    );
  }

  return (
    <BulkPurchaseForm
      projects={projects}
      onPurchaseSuccess={() => {
        void refreshInventory();
      }}
    />
  );
}
