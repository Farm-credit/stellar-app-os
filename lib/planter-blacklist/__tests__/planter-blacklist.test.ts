import { beforeEach, describe, expect, it } from 'vitest';
import { Keypair } from '@stellar/stellar-sdk';
import {
  assertAddressAllowedForEscrow,
  createBlacklistFlag,
  getAppealEvidenceById,
  getBlacklistAppealById,
  lookupBlacklistStatus,
  PlanterBlacklistedError,
  resetInMemoryBlacklistStore,
  reviewBlacklistAppeal,
  saveAppealEvidence,
  submitBlacklistAppeal,
} from '../index';

const DEMO_ADDRESS = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';
const TX_HASH = 'b'.repeat(64);

describe('planter blacklist store & service', () => {
  beforeEach(() => {
    delete process.env.DATABASE_URL;
    delete process.env.PLANTER_BLACKLIST_CONTRACT_ID;
    delete process.env.SOROBAN_RPC_URL;
    resetInMemoryBlacklistStore(true);
  });

  it('reports seeded flagged address with reason code metadata', async () => {
    const status = await lookupBlacklistStatus(DEMO_ADDRESS);
    expect(status.blacklisted).toBe(true);
    expect(status.reasonCode).toBe('FRAUD_OR_FALSE_CERTIFICATE');
    expect(status.reasonLabel).toContain('Fraud');
    expect(status.reasonDescription).toBeTruthy();
    expect(status.appealGuidance).toBeTruthy();
    expect(status.canAppeal).toBe(true);
    expect(status.flag?.stellarAddress).toBe(DEMO_ADDRESS);
  });

  it('reports unknown addresses as not blacklisted', async () => {
    const unknown = Keypair.random().publicKey();
    const status = await lookupBlacklistStatus(unknown);
    expect(status.blacklisted).toBe(false);
    expect(status.flag).toBeNull();
    expect(status.canAppeal).toBe(false);
    await expect(assertAddressAllowedForEscrow(unknown)).resolves.toMatchObject({
      blacklisted: false,
    });
  });

  it('blocks blacklisted addresses from new escrow disbursements', async () => {
    await expect(assertAddressAllowedForEscrow(DEMO_ADDRESS)).rejects.toBeInstanceOf(
      PlanterBlacklistedError
    );
  });

  it('records a flag and rejects duplicate active flags', async () => {
    const address = Keypair.random().publicKey();
    const flag = await createBlacklistFlag({
      address,
      reasonCode: 'UPHELD_DISPUTE',
      reasonDetails: 'Dispute #42 upheld',
      blacklistedBy: 'GOV',
    });
    expect(flag.status).toBe('active');
    const status = await lookupBlacklistStatus(address);
    expect(status.blacklisted).toBe(true);
    expect(status.reasonCode).toBe('UPHELD_DISPUTE');

    await expect(
      createBlacklistFlag({ address, reasonCode: 'OTHER_GOVERNANCE' })
    ).rejects.toMatchObject({ code: 'FLAG_ALREADY_EXISTS', status: 409 });
  });

  it('uploads evidence, submits an appeal, and blocks duplicates', async () => {
    const evidence = await saveAppealEvidence({
      filename: 'field-proof.pdf',
      contentType: 'application/pdf',
      size: 4,
      sha256: 'c'.repeat(64),
      content: Buffer.from('%PDF'),
    });
    const stored = await getAppealEvidenceById(evidence.id);
    expect(stored?.filename).toBe('field-proof.pdf');
    expect(stored?.content.toString()).toBe('%PDF');

    const appeal = await submitBlacklistAppeal({
      address: DEMO_ADDRESS,
      statement: 'My planting certificate was verified by an independent field auditor.',
      evidenceIds: [evidence.id],
    });
    expect(appeal.status).toBe('pending');
    expect(appeal.evidence).toHaveLength(1);
    expect(appeal.evidence[0].id).toBe(evidence.id);

    const status = await lookupBlacklistStatus(DEMO_ADDRESS);
    expect(status.activeAppeal?.id).toBe(appeal.id);
    expect(status.canAppeal).toBe(false);

    await expect(
      submitBlacklistAppeal({
        address: DEMO_ADDRESS,
        statement: 'A duplicate appeal while the first is still pending should be rejected.',
      })
    ).rejects.toMatchObject({ code: 'APPEAL_ALREADY_OPEN', status: 409 });
  });

  it('rejects appeals for non-blacklisted addresses and invalid payloads', async () => {
    const unknown = Keypair.random().publicKey();
    await expect(
      submitBlacklistAppeal({
        address: unknown,
        statement: 'This address is not flagged so there is nothing to appeal here.',
      })
    ).rejects.toMatchObject({ code: 'NOT_BLACKLISTED', status: 404 });

    await expect(
      submitBlacklistAppeal({ address: 'not-a-key', statement: 'short' })
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR', status: 400 });
  });

  it('reinstates a flagged address on an approved appeal with tx proof', async () => {
    const appeal = await submitBlacklistAppeal({
      address: DEMO_ADDRESS,
      statement: 'Independent auditor confirmed my planting certificate is valid.',
    });

    const result = await reviewBlacklistAppeal({
      appealId: appeal.id,
      decision: 'reinstate',
      txHash: TX_HASH,
      reviewerAddress: 'GOVERNANCE_REVIEWER',
      notes: 'Evidence verified with verifier.',
    });

    expect(result.proof.valid).toBe(true);
    expect(result.appeal.status).toBe('reinstated');
    expect(result.appeal.decisionTxHash).toBe(TX_HASH);
    expect(result.flag?.status).toBe('reinstated');

    const status = await lookupBlacklistStatus(DEMO_ADDRESS);
    expect(status.blacklisted).toBe(false);
    expect(status.latestAppeal?.status).toBe('reinstated');
  });

  it('upholds the flag and rejects invalid tx proofs or double decisions', async () => {
    const appeal = await submitBlacklistAppeal({
      address: DEMO_ADDRESS,
      statement: 'I would like governance to review the evidence for this flag.',
    });

    await expect(
      reviewBlacklistAppeal({
        appealId: appeal.id,
        decision: 'uphold',
        txHash: 'not-a-tx-hash',
        reviewerAddress: 'GOV',
      })
    ).rejects.toMatchObject({ code: 'INVALID_TX_PROOF', status: 400 });

    const upheld = await reviewBlacklistAppeal({
      appealId: appeal.id,
      decision: 'uphold',
      txHash: TX_HASH,
      reviewerAddress: 'GOV',
    });
    expect(upheld.appeal.status).toBe('upheld');
    expect(upheld.flag?.status).toBe('active');

    const status = await lookupBlacklistStatus(DEMO_ADDRESS);
    expect(status.blacklisted).toBe(true);
    expect(status.latestAppeal?.status).toBe('upheld');

    await expect(
      reviewBlacklistAppeal({
        appealId: appeal.id,
        decision: 'reinstate',
        txHash: TX_HASH,
        reviewerAddress: 'GOV',
      })
    ).rejects.toMatchObject({ code: 'APPEAL_ALREADY_DECIDED', status: 409 });
  });

  it('returns null for unknown appeal id', async () => {
    await expect(getBlacklistAppealById('missing')).resolves.toBeNull();
  });
});
