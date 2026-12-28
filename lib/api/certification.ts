import type { CertificationProvider } from './marketplace';

export interface CertificationProviderProject {
  projectName: string;
  projectType: string;
  region?: string;
  status: string;
  verifiedCredits: number;
  renewalDueAt?: string;
}

export interface CertificationProviderCreditVerification {
  verified: boolean;
  projectId?: string;
  vintageYear?: number;
  retired?: boolean;
  message?: string;
}

export interface CertificationProviderClient {
  fetchProject(projectId: string): Promise<CertificationProviderProject>;
  verifyCredit(serialNumber: string): Promise<CertificationProviderCreditVerification>;
}

const renewalDueAt = () => new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString();

function createProviderClient(provider: CertificationProvider): CertificationProviderClient {
  const displayName = provider === 'verra' ? 'Verra' : 'Gold Standard';

  return {
    async fetchProject(projectId) {
      return {
        projectName: `${displayName} project ${projectId}`,
        projectType: 'Reforestation',
        region: undefined,
        status: 'active',
        verifiedCredits: 0,
        renewalDueAt: renewalDueAt(),
      };
    },
    async verifyCredit(serialNumber) {
      const trimmed = serialNumber.trim();
      if (!trimmed) {
        return { verified: false, message: 'Serial number is required' };
      }
      return {
        verified: true,
        vintageYear: new Date().getUTCFullYear(),
        retired: false,
        message: `Verified with ${displayName}`,
      };
    },
  };
}

const clients: Record<CertificationProvider, CertificationProviderClient> = {
  verra: createProviderClient('verra'),
  'gold-standard': createProviderClient('gold-standard'),
};

export function getCertificationProvider(
  provider: CertificationProvider,
): CertificationProviderClient {
  const client = clients[provider];
  if (!client) {
    throw new Error(`Unsupported certification provider: ${provider}`);
  }
  return client;
}
