/**
 * Insurable reforestation plots — Issue #2014
 *
 * Only active, verified plots from the platform project catalogue are
 * insurable. The figures below are deterministic demo data in the same style
 * as the rest of the app's mock registry.
 */

import type { InsurancePlot } from './types';

export const INSURABLE_PLOTS: InsurancePlot[] = [
  {
    id: 'plot-amazon-001',
    projectId: 'proj-001',
    name: 'Amazon Basin Reforestation Plot A',
    region: 'Pará',
    country: 'Brazil',
    areaHectares: 420,
    treeCount: 38_400,
    species: 'Mixed native (Bertholletia excelsa, Ceiba pentandra)',
    plantedAt: '2023-02-15',
    verificationStatus: 'Verra (VCS)',
    riskRating: 'Medium',
    insurableValueUsd: 1_250_000,
    status: 'active',
  },
  {
    id: 'plot-senegal-006',
    projectId: 'proj-006',
    name: 'Great Green Wall Shelterbelt Plot 12',
    region: 'Louga',
    country: 'Senegal',
    areaHectares: 180,
    treeCount: 21_600,
    species: 'Acacia senegal, Balanites aegyptiaca',
    plantedAt: '2024-07-01',
    verificationStatus: 'Verra (VCS)',
    riskRating: 'Low',
    insurableValueUsd: 620_000,
    status: 'active',
  },
  {
    id: 'plot-peatland-007',
    projectId: 'proj-007',
    name: 'Boreal Peatland Rewetting Block C',
    region: 'Ontario',
    country: 'Canada',
    areaHectares: 260,
    treeCount: 15_000,
    species: 'Picea mariana, Larix laricina',
    plantedAt: '2023-09-20',
    verificationStatus: 'Gold Standard',
    riskRating: 'High',
    insurableValueUsd: 980_000,
    status: 'active',
  },
  {
    id: 'plot-mangrove-004',
    projectId: 'proj-004',
    name: 'Mahakam Delta Mangrove Restoration Plot 4',
    region: 'East Kalimantan',
    country: 'Indonesia',
    areaHectares: 95,
    treeCount: 28_500,
    species: 'Rhizophora mucronata, Avicennia marina',
    plantedAt: '2024-01-10',
    verificationStatus: 'Plan Vivo',
    riskRating: 'High',
    insurableValueUsd: 760_000,
    status: 'active',
  },
];

export function listInsurablePlots(): InsurancePlot[] {
  return INSURABLE_PLOTS.filter((plot) => plot.status === 'active');
}

export function getInsurablePlot(plotId: string): InsurancePlot | null {
  return listInsurablePlots().find((plot) => plot.id === plotId) ?? null;
}
