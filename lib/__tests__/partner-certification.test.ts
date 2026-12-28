import { beforeEach, describe, expect, it } from 'vitest';
import {
  PartnerCertificationError,
  addRenewalDocument,
  evaluateStandards,
  getActiveCertification,
  getCertificationStatus,
  getProviderAdapter,
  getRenewalDocuments,
  getRenewalReminders,
  isPartnerCertified,
  parseApplicationInput,
  resetPartnerCertificationsForTest,
  reviewApplication,
  submitApplication,
  syncCertificationProject,
  verifyCredit,
  type CertificationApplicationInput,
} from '../partner-certification';

const good: CertificationApplicationInput = {
  partnerId: 'partner-acme',
  organisationName: 'Acme Foundation',
  contactEmail: 'ops@acme.org',
  nativeTrees: 900,
  totalTrees: 1000,
  monitoringVisitsPerYear: 4,
  reportedSurvivalRate: 88,
  reportsPerYear: 4,
  evidenceUrl: 'https://acme.org/evidence.pdf',
  attested: true,
};

beforeEach(() => resetPartnerCertificationsForTest());

describe('evaluateStandards (#1691)', () => {
  it('passes a compliant application', () => {
    expect(evaluateStandards(good).every((c) => c.passed)).toBe(true);
  });

  it('fails each standard independently', () => {
    const failed = (patch: Partial<CertificationApplicationInput>) =>
      evaluateStandards({ ...good, ...patch })
        .filter((c) => !c.passed)
        .map((c) => c.standard);
    expect(failed({ nativeTrees: 500 })).toEqual(['species_selection']);
    expect(failed({ reportedSurvivalRate: 60 })).toEqual(['survival_monitoring']);
    expect(failed({ monitoringVisitsPerYear: 1 })).toEqual(['survival_monitoring']);
    expect(failed({ reportsPerYear: 1 })).toEqual(['reporting']);
  });
});

describe('parseApplicationInput', () => {
  it('requires the attestation and valid values', () => {
    expect(() => parseApplicationInput({ ...good, attested: false })).toThrow(
      PartnerCertificationError
    );
    expect(() => parseApplicationInput({ ...good, nativeTrees: 2000 })).toThrow(/exceed/);
    expect(() => parseApplicationInput({ ...good, contactEmail: 'nope' })).toThrow(/email/);
    expect(parseApplicationInput({ ...good }).partnerId).toBe('partner-acme');
  });
});

describe('review workflow', () => {
  it('approves a compliant application and issues a badge', () => {
    const app = submitApplication(good);
    expect(isPartnerCertified('partner-acme')).toBe(false);
    const approved = reviewApplication(app.id, 'approve', 'Looks good');
    expect(approved.status).toBe('approved');
    expect(isPartnerCertified('partner-acme')).toBe(true);
    expect(getActiveCertification('partner-acme')?.expiresAt).not.toBeNull();
  });

  it('refuses to approve an application that misses a standard', () => {
    const app = submitApplication({ ...good, reportsPerYear: 0 });
    expect(() => reviewApplication(app.id, 'approve', null)).toThrow(/standards not met/);
  });

  it('requires a note to reject and blocks double reviews', () => {
    const app = submitApplication(good);
    expect(() => reviewApplication(app.id, 'reject', '')).toThrow(/note is required/);
    reviewApplication(app.id, 'reject', 'Missing survival data');
    expect(() => reviewApplication(app.id, 'approve', null)).toThrow(/already been reviewed/);
    expect(isPartnerCertified('partner-acme')).toBe(false);
  });

  it('expires certifications', () => {
    const app = submitApplication(good, new Date('2024-01-01T00:00:00Z'));
    reviewApplication(app.id, 'approve', null, new Date('2024-01-02T00:00:00Z'));
    expect(isPartnerCertified('partner-acme', new Date('2025-01-01T00:00:00Z'))).toBe(true);
    expect(isPartnerCertified('partner-acme', new Date('2027-01-01T00:00:00Z'))).toBe(false);
  });

  it('rejects a second open application and unknown ids', () => {
    submitApplication(good);
    expect(() => submitApplication(good)).toThrow(/already under review/);
    expect(() => reviewApplication('missing', 'approve', null)).toThrow(/not found/);
  });
});

// ─── Certification integration — Verra / Gold Standard (Issue #1286) ────────

describe('provider adapters (#1286)', () => {
  it('returns Verra and Gold Standard adapters', () => {
    expect(getProviderAdapter('verra').provider).toBe('verra');
    expect(getProviderAdapter('gold_standard').provider).toBe('gold_standard');
  });

  it('rejects unsupported providers', () => {
    expect(() => getProviderAdapter('climate_action_reserve' as never)).toThrow(
      PartnerCertificationError
    );
  });

  it('fetches a project record with registry URLs', async () => {
    const verra = await getProviderAdapter('verra').fetchProject('1234');
    expect(verra.providerProjectId).toBe('1234');
    expect(verra.registryUrl).toContain('verra.org');
    expect(verra.standard).toBe('verra');

    const gs = await getProviderAdapter('gold_standard').fetchProject('GS-5678');
    expect(gs.registryUrl).toContain('goldstandard.org');
    expect(gs.standard).toBe('gold_standard');
  });

  it('verifies a credit serial number', async () => {
    const ok = await verifyCredit('verra', '1234', 'VCS-1234-001');
    expect(ok.valid).toBe(true);
    expect(ok.reason).toBeNull();

    const bad = await verifyCredit('gold_standard', '5678', '   ');
    expect(bad.valid).toBe(false);
    expect(bad.reason).toMatch(/serial number/i);
  });
});

describe('syncCertificationProject (#1286)', () => {
  it('pulls project data and upserts a certification record', async () => {
    const { record, job } = await syncCertificationProject('partner-acme', 'verra', 'VCS-1000');
    expect(record.provider).toBe('verra');
    expect(record.providerProjectId).toBe('VCS-1000');
    expect(record.partnerId).toBe('partner-acme');
    expect(record.status).toBe('active');
    expect(job.status).toBe('completed');
    expect(job.recordId).toBe(record.id);
  });

  it('updates an existing record on re-sync', async () => {
    const first = await syncCertificationProject('partner-acme', 'verra', 'VCS-1000');
    const second = await syncCertificationProject('partner-acme', 'verra', 'VCS-1000');
    expect(second.record.id).toBe(first.record.id);
  });
});

describe('renewal documents and reminders (#1286)', () => {
  it('stores and lists renewal documents for a record', async () => {
    const { record } = await syncCertificationProject('partner-acme', 'verra', 'VCS-1000');
    const doc = addRenewalDocument(
      record.id,
      'verification-report.pdf',
      'https://acme.org/report.pdf'
    );
    expect(doc.recordId).toBe(record.id);
    expect(getRenewalDocuments(record.id)).toHaveLength(1);
  });

  it('rejects documents with invalid URLs', async () => {
    const { record } = await syncCertificationProject('partner-acme', 'verra', 'VCS-1000');
    expect(() => addRenewalDocument(record.id, 'bad', 'not-a-url')).toThrow(
      PartnerCertificationError
    );
  });

  it('raises renewal reminders for records near expiry', async () => {
    const { record } = await syncCertificationProject('partner-acme', 'verra', 'VCS-1000');
    // Force the record to expire soon.
    const soon = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
    // Re-sync won't change validUntil, so mutate via a direct call path:
    // the reminder logic reads validUntil from the stored record.
    record.validUntil = soon;
    const reminders = getRenewalReminders();
    const mine = reminders.find((r) => r.recordId === record.id);
    expect(mine).toBeDefined();
    expect(mine!.daysUntilDue).toBeLessThanOrEqual(30);
    expect(mine!.overdue).toBe(false);
  });
});

describe('getCertificationStatus (#1286)', () => {
  it('aggregates records and reminders for a partner', async () => {
    await syncCertificationProject('partner-acme', 'verra', 'VCS-1000');
    const status = getCertificationStatus('partner-acme');
    expect(status.partnerId).toBe('partner-acme');
    expect(status.records).toHaveLength(1);
    expect(status.certified).toBe(true);
  });
});
