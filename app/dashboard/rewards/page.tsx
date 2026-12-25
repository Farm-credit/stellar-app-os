'use client';

import type { Metadata } from 'next';
import { SponsorImpactHub } from '@/components/organisms/SponsorImpact/SponsorImpactHub';
import { useLanguage } from '@/contexts/LanguageContext';
import { LanguageSelector } from '@/components/molecules/LanguageSelector/LanguageSelector';

export default function RewardsPage() {
  const { t } = useLanguage();

  return (
    <main className="min-h-screen bg-background px-4 pb-16 pt-24 md:px-8 lg:px-12">
      <div className="mx-auto max-w-7xl">
        <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="text-2xl font-semibold text-foreground md:text-3xl">
              {t('rewards.page.title', 'Sponsor Rewards')}
            </h1>
            <p className="mt-1 text-sm text-muted-foreground md:text-base">
              {t(
                'rewards.page.description',
                'Earn and redeem loyalty points for trees and eco-products.'
              )}
            </p>
          </div>
          <LanguageSelector />
        </div>
        <SponsorImpactHub initialTab="rewards" />
      </div>
    </main>
  );
}