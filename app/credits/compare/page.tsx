'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ComparisonTool } from '@/components/organisms/ComparisonTool/ComparisonTool';
import { useAppTranslation } from '@/hooks/useTranslation';
import { Text } from '@/components/atoms/Text';
import type { CarbonProject } from '@/lib/types/carbonProjects';

export default function ComparePage() {
  const router = useRouter();
  const { t } = useAppTranslation();
  const [projects, setProjects] = useState<CarbonProject[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadProjects = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch('/api/credits/projects', {
        method: 'GET',
        headers: { Accept: 'application/json' },
        cache: 'no-store',
        signal,
      });
      if (!response.ok) {
        throw new Error(`Failed to load projects (${response.status})`);
      }
      const data = await response.json();
      const list: CarbonProject[] = Array.isArray(data)
        ? data
        : Array.isArray(data?.projects)
          ? data.projects
          : [];
      setProjects(list);
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') return;
      setError(err instanceof Error ? err.message : 'Failed to load projects');
      setProjects([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void loadProjects(controller.signal);
    return () => controller.abort();
  }, [loadProjects]);

  const handleAddToCart = useCallback(
    (projectId: string) => {
      router.push(`/credits/purchase?projectId=${projectId}`);
    },
    [router]
  );

  return (
    <main id="main-content" className="container mx-auto px-4 py-8 max-w-7xl">
      <header className="mb-8">
        <Text variant="h2" as="h1" className="mb-2">
          {t('purchase.compareTitle')}
        </Text>
        <Text variant="muted" as="p">
          {t('purchase.compareSubtitle')}
        </Text>
      </header>

      {loading ? (
        <div role="status" aria-live="polite" className="py-12 text-center">
          <Text variant="muted" as="p">
            {t('common.loading')}
          </Text>
        </div>
      ) : error ? (
        <div role="alert" className="py-12 text-center">
          <Text variant="muted" as="p" className="mb-4">
            {error}
          </Text>
          <button
            type="button"
            onClick={() => void loadProjects()}
            className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-white hover:bg-primary/90"
          >
            {t('common.retry')}
          </button>
        </div>
      ) : projects.length === 0 ? (
        <div className="py-12 text-center">
          <Text variant="muted" as="p">
            {t('purchase.noProjects')}
          </Text>
        </div>
      ) : (
        <ComparisonTool projects={projects} onAddToCart={handleAddToCart} />
      )}
    </main>
  );
}