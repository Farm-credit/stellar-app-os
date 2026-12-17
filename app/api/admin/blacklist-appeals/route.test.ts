import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Keypair } from '@stellar/stellar-sdk';

const mockIsAdminRequest = vi.fn<() => Promise<boolean>>();

vi.mock('@/lib/auth/admin', () => ({
  isAdminRequest: () => mockIsAdminRequest(),
}));

import { GET as listAppeals } from './route';
import { PATCH as decideAppeal } from './[id]/route';
import { GET as downloadEvidence } from './evidence/[evidenceId]/route';
import { resetInMemoryBlacklistStore, saveAppealEvidence, submitBlacklistAppeal, lookupBlacklistStatus } from '@/lib/planter-blacklist';
import { POST as createFlag } from '../planter-blacklist/route';

const DEMO_ADDRESS = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';
const TX_HASH = 'd'.repeat(64);

describe('/api/admin/blacklist-appeals', () => {
  beforeEach(() => {
    delete process.env.DATABASE_URL;
    delete process.env.PLANTER_BLACKLIST_CONTRACT_ID;
    delete process.env.SOROBAN_RPC_URL;
    resetInMemoryBlacklistStore(true);
    mockIsAdminRequest.mockReset();
    mockIsAdminRequest.mockResolvedValue(true);
  });

  it('rejects unauthenticated admin requests with 401', async () => {
    mockIsAdminRequest.mockResolvedValue(false);
    const res = await listAppeals(
      new Request('http://localhost/api/admin/blacklist-appeals')
    );
    expect(res.status).toBe(401);
  });

  it('lists appeals with summary for admins', async () => {
    const evidence = await saveAppealEvidence({
      filename: 'proof.pdf',
      contentType: 'application/pdf',
      size: 4,
      sha256: 'e'.repeat(64),
      content: Buffer.from('%PDF'),
    });
    const appeal = await submitBlacklistAppeal({
      address: DEMO_ADDRESS,
      statement: 'Independent auditor confirmed my planting certificate is valid.',
      evidenceIds: [evidence.id],
    });

    const res = await listAppeals(
      new Request('http://localhost/api/admin/blacklist-appeals?status=pending')
    );
    const data = await res.json();
    expect(res.status).toBe(200);
    expect(data.summary.pending).toBe(1);
    expect(data.appeals).toHaveLength(1);
    expect(data.appeals[0].id).toBe(appeal.id);
    expect(data.appeals[0].flag.id).toBe('blflag_seed_demo');
  });

  it('reinstates a planter with a valid on-chain tx proof', async () => {
    const appeal = await submitBlacklistAppeal({
      address: DEMO_ADDRESS,
      statement: 'Independent auditor confirmed my planting certificate is valid.',
    });

    const res = await decideAppeal(
      new Request(`http://localhost/api/admin/blacklist-appeals/${appeal.id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          decision: 'reinstate',
          txHash: TX_HASH,
          reviewerAddress: 'GOV_REVIEWER',
          notes: 'Verified evidence',
        }),
      }),
      { params: Promise.resolve({ id: appeal.id }) }
    );
    const data = await res.json();
    expect(res.status).toBe(200);
    expect(data.success).toBe(true);
    expect(data.appeal.status).toBe('reinstated');
    expect(data.flag.status).toBe('reinstated');
    expect(data.proof.valid).toBe(true);

    const status = await lookupBlacklistStatus(DEMO_ADDRESS);
    expect(status.blacklisted).toBe(false);
  });

  it('rejects an invalid tx proof and upholds flags with valid proof', async () => {
    const appeal = await submitBlacklistAppeal({
      address: DEMO_ADDRESS,
      statement: 'I would like governance to review the evidence for this flag.',
    });

    const invalid = await decideAppeal(
      new Request(`http://localhost/api/admin/blacklist-appeals/${appeal.id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          decision: 'uphold',
          txHash: 'not-valid',
          reviewerAddress: 'GOV_REVIEWER',
        }),
      }),
      { params: Promise.resolve({ id: appeal.id }) }
    );
    expect(invalid.status).toBe(400);

    const upheld = await decideAppeal(
      new Request(`http://localhost/api/admin/blacklist-appeals/${appeal.id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          decision: 'uphold',
          txHash: TX_HASH,
          reviewerAddress: 'GOV_REVIEWER',
        }),
      }),
      { params: Promise.resolve({ id: appeal.id }) }
    );
    const data = await upheld.json();
    expect(upheld.status).toBe(200);
    expect(data.appeal.status).toBe('upheld');
    expect(data.flag.status).toBe('active');
  });

  it('serves uploaded evidence to authenticated admins only', async () => {
    const evidence = await saveAppealEvidence({
      filename: 'field-proof.pdf',
      contentType: 'application/pdf',
      size: 4,
      sha256: 'f'.repeat(64),
      content: Buffer.from('%PDF'),
    });

    mockIsAdminRequest.mockResolvedValue(false);
    const unauth = await downloadEvidence(
      new Request(`http://localhost/api/admin/blacklist-appeals/evidence/${evidence.id}`),
      { params: Promise.resolve({ evidenceId: evidence.id }) }
    );
    expect(unauth.status).toBe(401);

    mockIsAdminRequest.mockResolvedValue(true);
    const res = await downloadEvidence(
      new Request(`http://localhost/api/admin/blacklist-appeals/evidence/${evidence.id}`),
      { params: Promise.resolve({ evidenceId: evidence.id }) }
    );
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/pdf');
    expect(Buffer.from(await res.arrayBuffer()).toString()).toBe('%PDF');
  });

  it('allows admins to record a blacklist flag with reason code', async () => {
    const address = Keypair.random().publicKey();
    const res = await createFlag(
      new Request('http://localhost/api/admin/planter-blacklist', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          address,
          reasonCode: 'SANCTIONS_OR_AML',
          reasonDetails: 'Sanctions screening match pending review',
        }),
      })
    );
    const data = await res.json();
    expect(res.status).toBe(201);
    expect(data.flag.stellarAddress).toBe(address);
    expect(data.flag.reasonCode).toBe('SANCTIONS_OR_AML');

    const duplicate = await createFlag(
      new Request('http://localhost/api/admin/planter-blacklist', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ address, reasonCode: 'OTHER_GOVERNANCE' }),
      })
    );
    expect(duplicate.status).toBe(409);
  });
});
