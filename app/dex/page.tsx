import type { Metadata } from 'next';
import { CarbonDexAmm } from '@/components/dex/CarbonDexAmm';

export const metadata: Metadata = {
  title: 'Carbon DEX — AMM Liquidity Pool | Farm Credit',
  description:
    'Swap CARBON and USDC tokens, provide liquidity, and track accrued LP fees on the Stellar Soroban Carbon DEX.',
};

export default function CarbonDexPage() {
  return <CarbonDexAmm />;
}
