import type { Metadata } from 'next';
import { CarbonInsurancePortal } from '@/components/organisms/CarbonInsurance/CarbonInsurancePortal';

export const metadata: Metadata = {
  title: 'Carbon Insurance | Stellar App OS',
  description:
    'Quote premiums, bind coverage for reforestation plots, and file documented loss claims against a transparent reserve pool.',
};

export default function CarbonInsurancePage() {
  return (
    <main className="min-h-screen bg-background px-4 pb-16 pt-24 md:px-8 lg:px-12">
      <CarbonInsurancePortal />
    </main>
  );
}
