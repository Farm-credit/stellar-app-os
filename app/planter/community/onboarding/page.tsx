import type { Metadata } from 'next';
import { CommunityPlanterOnboardingWizard } from '@/components/organisms/CommunityPlanterOnboardingWizard/CommunityPlanterOnboardingWizard';

export const metadata: Metadata = {
  title: 'Community planter onboarding | FarmCredit',
  description:
    'Guided onboarding for urban gardeners, schools, youth groups and community organisations joining urban reforestation.',
};

export default function CommunityPlanterOnboardingPage() {
  return (
    <main className="min-h-screen bg-[radial-gradient(circle_at_top_left,_rgba(16,185,129,0.16),_transparent_45%),linear-gradient(135deg,_rgba(13,11,33,0.98),_rgba(13,11,33,0.92))] px-4 py-10 sm:px-6 lg:px-8">
      <div className="mx-auto max-w-7xl">
        <CommunityPlanterOnboardingWizard />
      </div>
    </main>
  );
}
