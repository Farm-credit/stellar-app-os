import { beforeEach, describe, expect, it } from 'vitest';
import { POST as uploadEvidence } from './route';
import { POST as submitAppeal } from '../appeals/route';
import { resetInMemoryBlacklistStore } from '@/lib/planter-blacklist/store';

const DEMO_ADDRESS = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';
const STATEMENT = 'My planting certificate was verified by an independent field auditor.';

function jpegFile(): File {
  const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
  return new File([bytes], 'field-photo.jpg', { type: 'image/jpeg' });
}

describe('/api/planter-blacklist evidence & appeals', () => {
  beforeEach(() => {
    delete process.env.DATABASE_URL;
    delete process.env.PLANTER_BLACKLIST_CONTRACT_ID;
    delete process.env.SOROBAN_RPC_URL;
    resetInMemoryBlacklistStore(true);
  });

  it('uploads supporting evidence and returns integrity metadata', async () => {
    const form = new FormData();
    form.append('file', jpegFile());
    const res = await uploadEvidence(
      new Request('http://localhost/api/planter-blacklist/evidence', {
        method: 'POST',
        body: form,
      })
    );
    const data = await res.json();
    expect(res.status).toBe(201);
    expect(data.success).toBe(true);
    expect(data.evidence.filename).toBe('field-photo.jpg');
    expect(data.evidence.size).toBe(6);
    expect(data.evidence.sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it('rejects unsupported evidence types and mismatched content', async () => {
    const form = new FormData();
    form.append('file', new File(['hello'], 'notes.txt', { type: 'text/plain' }));
    const badType = await uploadEvidence(
      new Request('http://localhost/api/planter-blacklist/evidence', {
        method: 'POST',
        body: form,
      })
    );
    expect(badType.status).toBe(415);

    const mismatch = new FormData();
    mismatch.append(
      'file',
      new File(['not-a-image'], 'fake.png', { type: 'image/png' })
    );
    const badMagic = await uploadEvidence(
      new Request('http://localhost/api/planter-blacklist/evidence', {
        method: 'POST',
        body: mismatch,
      })
    );
    expect(badMagic.status).toBe(415);
  });

  it('submits an appeal with uploaded evidence', async () => {
    const form = new FormData();
    form.append('file', jpegFile());
    const uploadRes = await uploadEvidence(
      new Request('http://localhost/api/planter-blacklist/evidence', {
        method: 'POST',
        body: form,
      })
    );
    const uploaded = await uploadRes.json();

    const res = await submitAppeal(
      new Request('http://localhost/api/planter-blacklist/appeals', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          address: DEMO_ADDRESS,
          statement: STATEMENT,
          evidenceIds: [uploaded.evidence.id],
        }),
      })
    );
    const data = await res.json();
    expect(res.status).toBe(201);
    expect(data.success).toBe(true);
    expect(data.appeal.status).toBe('pending');
    expect(data.appeal.evidence).toHaveLength(1);
  });

  it('rejects malformed JSON and validation failures', async () => {
    const badJson = await submitAppeal(
      new Request('http://localhost/api/planter-blacklist/appeals', {
        method: 'POST',
        body: '{',
      })
    );
    expect(badJson.status).toBe(400);

    const invalid = await submitAppeal(
      new Request('http://localhost/api/planter-blacklist/appeals', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ address: DEMO_ADDRESS, statement: 'too short' }),
      })
    );
    expect(invalid.status).toBe(400);
  });
});
