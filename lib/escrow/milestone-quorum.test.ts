import { beforeEach, describe, expect, it } from 'vitest';
import {
  approveMilestoneWithQuorum,
  getMilestoneQuorum,
  MilestoneQuorumError,
  resetMilestoneQuorums,
} from './milestone-quorum';

describe('milestone verifier quorum', () => {
  beforeEach(() => resetMilestoneQuorums());

  it('requires three independent approvals for large tranches', () => {
    expect(
      approveMilestoneWithQuorum({ projectId: 'p1', verifierAddress: 'v1', trancheCredits: 10001 })
        .status
    ).toBe('pending');
    expect(
      approveMilestoneWithQuorum({ projectId: 'p1', verifierAddress: 'v2', trancheCredits: 10001 })
        .status
    ).toBe('pending');
    const final = approveMilestoneWithQuorum({
      projectId: 'p1',
      verifierAddress: 'v3',
      trancheCredits: 10001,
    });
    expect(final.requiredApprovals).toBe(3);
    expect(final.status).toBe('quorum_reached');
    expect(final.approvals).toEqual(['v1', 'v2', 'v3']);
  });

  it('releases a small tranche after one approval', () => {
    const result = approveMilestoneWithQuorum({
      projectId: 'p2',
      verifierAddress: 'v1',
      trancheCredits: 10000,
    });
    expect(result.requiredApprovals).toBe(1);
    expect(result.status).toBe('quorum_reached');
  });

  it('rejects duplicate verifiers and changing tranche amounts', () => {
    approveMilestoneWithQuorum({ projectId: 'p3', verifierAddress: 'v1', trancheCredits: 12000 });
    expect(() =>
      approveMilestoneWithQuorum({ projectId: 'p3', verifierAddress: 'v1', trancheCredits: 12000 })
    ).toThrowError(
      new MilestoneQuorumError('duplicate_approval', 'Verifier has already approved this milestone')
    );
    expect(() =>
      approveMilestoneWithQuorum({ projectId: 'p3', verifierAddress: 'v2', trancheCredits: 12001 })
    ).toThrow('trancheCredits cannot change');
    expect(getMilestoneQuorum('p3')?.approvals).toEqual(['v1']);
  });
});
