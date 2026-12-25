'use client';

import { useState, useCallback, useMemo, useEffect, type JSX } from 'react';
import { useRouter, usePathname } from 'next/navigation';
import { CreditSelectionStep } from '@/components/organisms/CreditSelectionStep/CreditSelectionStep';
import { ProgressStepper } from '@/components/molecules/ProgressStepper/ProgressStepper';
import { Button } from '@/components/atoms/Button';
import {
  buildPurchaseFlowSteps,
  getCurrentStepFromPath,
  getCompletedSteps,
} from '@/lib/utils/purchaseFlow';
import { useAppTranslation } from '@/hooks/useTranslation';
import type { CreditSelectionState, CarbonProject } from '@/lib/types/carbon';

export default function PurchasePage(): JSX.Element {
  const router = useRouter();
  const pathname = usePathname();
  const { t } = useAppTranslation();
  const [selection, setSelection] = useState<CreditSelectionState | null>(null);
  const [projects, setProjects] = useState<CarbonProject[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const loadProjects = useCallback(async (signal?: AbortSignal): Promise<void> => {
    setIsLoading(true);
    setError(null);
    try {
      const response = await fetch('/api/credits/projects', {
        method: 'GET',
        headers: { Accept: 'application/json' },
        cache: 'no-store',
        signal,
      });
      if (!response.ok) {
        throw new Error(`Failed to load carbon projects (status ${response.status})`);
      }
      const payload: unknown = await response.json();
      const list = Array.isArray(payload)
        ? payload
        : Array.isArray((payload as { projects?: unknown })?.projects)
          ? (payload as { projects: CarbonProject[] }).projects
          : [];
      setProjects(list as CarbonProject[]);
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

  const handleSelectionChange = useCallback((newSelection: CreditSelectionState): void => {
    setSelection(newSelection);
  }, []);

  const handleNext = (): void => {
    if (selection) {
      const selectionParam = encodeURIComponent(JSON.stringify(selection));
      router.push(`/credits/purchase/wallet?selection=${selectionParam}`);
    }
  };

  const canProceed =
    selection?.projectId && selection.quantity > 0 && selection.calculatedPrice > 0;

  const currentStepId = getCurrentStepFromPath(pathname);
  const completedSteps = getCompletedSteps(currentStepId, !!selection, false);
  const steps = useMemo(
    () => buildPurchaseFlowSteps(currentStepId, completedSteps, null),
    [currentStepId, completedSteps]
  );

  return (
    <main id="main-content" className="container mx-auto px-4 py-8 max-w-4xl">
      <div className="mb-8">
        <ProgressStepper steps={steps} />
      </div>
      {isLoading ? (
        <div role="status" aria-live="polite" className="py-12 text-center text-gray-500">
          {t('purchase.loadingProjects')}
        </div>
      ) : error ? (
        <div role="alert" className="py-12 text-center text-red-600">
          <p className="mb-4">{error}</p>
          <Button stellar="secondary" size="md" onClick={() => void loadProjects()}>
            {t('purchase.retry')}
          </Button>
        </div>
      ) : (
        <CreditSelectionStep
          projects={projects}
          onSelectionChange={handleSelectionChange}
        />
      )}
      <div className="flex justify-end pt-6">
        <Button
          stellar="primary"
          size="lg"
          onClick={handleNext}
          disabled={!canProceed}
          aria-label={t('purchase.nextAriaLabel')}
        >
          {t('purchase.nextButton')}
        </Button>
      </div>
    </main>
  );
}
