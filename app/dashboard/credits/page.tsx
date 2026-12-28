'use client';

import { Suspense } from 'react';
import { Text } from '@/components/atoms/Text';
import { CreditPortfolio } from '@/components/organisms/CreditPortfolio';
import { useLanguage } from '@/contexts/LanguageContext';

// Disable static generation for this page since it requires WalletContext
export const dynamic = 'force-dynamic';

function CreditsContent() {
  const { t } = useLanguage();

  return (
    <div className="container mx-auto max-w-6xl px-4 py-8">
      <div className="space-y-6">
        <div>
          <Text variant="h2" as="h1" className="mb-2">
            {t('credits.buyerPortfolio.title')}
          </Text>
          <Text variant="muted" as="p">
            {t('credits.buyerPortfolio.description')}
          </Text>
        </div>

        <CreditPortfolio />
      </div>
    </div>
  );
}

export default function DashboardCreditsPage() {
  const { t } = useLanguage();

  return (
    <Suspense
      fallback={
        <div className="container mx-auto max-w-6xl px-4 py-8">
          <div className="space-y-6">
            <div>
              <Text variant="h2" as="h1" className="mb-2">
                {t('credits.buyerPortfolio.title')}
              </Text>
              <Text variant="muted" as="p">
                {t('credits.buyerPortfolio.loading')}
              </Text>
            </div>
          </div>
        </div>
      }
    >
      <CreditsContent />
    </Suspense>
  );
}