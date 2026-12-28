export const LARGE_SCALE_CARBON_THRESHOLD = 10_000;
export const LARGE_SCALE_QUORUM = 3;

export type QuorumStatus = 'pending' | 'quorum_reached';

export interface MilestoneQuorum {
  projectId: string;
  milestoneId: number;
  trancheCredits: number;
  requiredApprovals: number;
  approvals: string[];
  status: QuorumStatus;
  updatedAt: string;
}

export class MilestoneQuorumError extends Error {
  readonly code: 'invalid_input' | 'duplicate_approval' | 'not_found';
  constructor(code: MilestoneQuorumError['code'], message: string) {
    super(message);
    this.name = 'MilestoneQuorumError';
    this.code = code;
  }
}

const quorums = new Map<string, MilestoneQuorum>();
const keyFor = (projectId: string, milestoneId: number) => `${projectId}:${milestoneId}`;

export function resetMilestoneQuorums(): void {
  quorums.clear();
}

export function getMilestoneQuorum(
  projectId: string,
  milestoneId = 1
): MilestoneQuorum | undefined {
  const value = quorums.get(keyFor(projectId, milestoneId));
  return value ? { ...value, approvals: [...value.approvals] } : undefined;
}

export function approveMilestoneWithQuorum(input: {
  projectId: string;
  milestoneId?: number;
  verifierAddress: string;
  trancheCredits: number;
}): MilestoneQuorum {
  const projectId = input.projectId?.trim();
  const verifierAddress = input.verifierAddress?.trim();
  const milestoneId = input.milestoneId ?? 1;
  if (!projectId || !verifierAddress || !Number.isInteger(milestoneId) || milestoneId < 1) {
    throw new MilestoneQuorumError(
      'invalid_input',
      'projectId, milestoneId, and verifierAddress are required'
    );
  }
  if (!Number.isFinite(input.trancheCredits) || input.trancheCredits <= 0) {
    throw new MilestoneQuorumError('invalid_input', 'trancheCredits must be positive');
  }
  const key = keyFor(projectId, milestoneId);
  const existing = quorums.get(key) ?? {
    projectId,
    milestoneId,
    trancheCredits: input.trancheCredits,
    requiredApprovals: input.trancheCredits > LARGE_SCALE_CARBON_THRESHOLD ? LARGE_SCALE_QUORUM : 1,
    approvals: [],
    status: 'pending' as const,
    updatedAt: new Date().toISOString(),
  };
  if (existing.trancheCredits !== input.trancheCredits) {
    throw new MilestoneQuorumError(
      'invalid_input',
      'trancheCredits cannot change after the first approval'
    );
  }
  if (existing.approvals.includes(verifierAddress)) {
    throw new MilestoneQuorumError(
      'duplicate_approval',
      'Verifier has already approved this milestone'
    );
  }
  existing.approvals.push(verifierAddress);
  existing.status =
    existing.approvals.length >= existing.requiredApprovals ? 'quorum_reached' : 'pending';
  existing.updatedAt = new Date().toISOString();
  quorums.set(key, existing);
  return { ...existing, approvals: [...existing.approvals] };
}
