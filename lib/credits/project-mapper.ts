import type { CarbonProject, ProjectType, VerificationStatus } from '@/lib/types/carbon';
import type { CarbonProjectInventory } from '@/lib/stellar/queries';

const PROJECT_TYPE_ALIASES: Record<string, ProjectType> = {
  reforestation: 'Reforestation',
  'renewable energy': 'Renewable Energy',
  'mangrove restoration': 'Mangrove Restoration',
  'sustainable agriculture': 'Sustainable Agriculture',
  other: 'Other',
};

function normalizeProjectType(value: string): ProjectType {
  return PROJECT_TYPE_ALIASES[value.trim().toLowerCase()] ?? 'Other';
}

function normalizeVerificationStatus(
  registry: string,
  verificationStatus: string
): VerificationStatus {
  if (verificationStatus.toLowerCase() !== 'verified') {
    return 'Pending';
  }
  const normalized = registry.trim().toLowerCase();
  if (normalized.includes('gold standard')) return 'Gold Standard';
  if (normalized.includes('verra') || normalized.includes('vcs')) return 'Verra (VCS)';
  if (normalized.includes('climate action')) return 'Climate Action Reserve';
  if (normalized.includes('plan vivo')) return 'Plan Vivo';
  return 'Pending';
}

export function toCarbonProject(inventory: CarbonProjectInventory): CarbonProject {
  const latitude =
    typeof inventory.latitude === 'number' && Number.isFinite(inventory.latitude)
      ? inventory.latitude
      : 0;
  const longitude =
    typeof inventory.longitude === 'number' && Number.isFinite(inventory.longitude)
      ? inventory.longitude
      : 0;

  return {
    id: inventory.id,
    name: inventory.name,
    description: inventory.description ?? '',
    vintageYear: inventory.vintageYear,
    pricePerTon: inventory.pricePerTon,
    availableSupply: inventory.availableSupply,
    isOutOfStock: inventory.availableSupply <= 0,
    type: normalizeProjectType(inventory.projectType),
    location: inventory.location,
    coordinates: { latitude, longitude },
    coBenefits: inventory.coBenefits ?? [],
    verificationStatus: normalizeVerificationStatus(
      inventory.registry,
      inventory.verificationStatus
    ),
  };
}
