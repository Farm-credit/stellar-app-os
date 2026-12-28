import { beforeEach, describe, expect, it } from 'vitest';
import { GET as LIST_APPLY, POST as APPLY_JSON } from '@/app/api/charity/apply/route';
import { GET as DOWNLOAD_REPORT } from '@/app/api/charity/impact-report/route';
import { GET as GET_PARTNER, PATCH as PATCH_PARTNER } from '@/app/api/charity/partners/[id]/route';
import { GET as LIST_PARTNERS, POST as SUBMIT_PARTNER } from '@/app/api/charity/partners/route';
import { resetCharityApplications } from '@/lib/charity/store';

const PARTNERS_URL = 'http://localhost/api/charity/partners';
const REPORT_URL = 'http://localhost/api/charity/impact-report';

function jsonRequest(url: string, body: unknown, method = 'POST') {
  return new Request(url, {
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

function multipartRequest(
  url: string,
  fields: Record<string, string>,
  file?: { filename: string; type: string; content: string }
) {
  const boundary = '----charity-test-boundary';
  const lines: string[] = [];

  for (const [name, value] of Object.entries(fields)) {
    lines.push(`--${boundary}`, `Content-Disposition: form-data; name="${name}"`, '', value);
  }

  if (file) {
    lines.push(
      `--${boundary}`,
      `Content-Disposition: form-data; name="logo"; filename="${file.filename}"`,
      `Content-Type: ${file.type}`,
      '',
      file.content
    );
  }

  lines.push(`--${boundary}--`, '');

  return new Request(url, {
    method: 'POST',
    headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
    body: lines.join('\r\n'),
  });
}

const VALID_FORM_FIELDS = {
  organizationName: 'Delta Coast Trust',
  contactEmail: 'team@deltacoast.org',
  registrationNumber: 'RC-1705',
  mission: 'Protect coastal forests with local communities.',
};

describe('/api/charity routes (#1705)', () => {
  beforeEach(() => {
    resetCharityApplications();
  });

  it('accepts the partner application form with a charity logo upload', async () => {
    const response = await SUBMIT_PARTNER(
      multipartRequest(PARTNERS_URL, VALID_FORM_FIELDS, {
        filename: 'logo.png',
        type: 'image/png',
        content: 'fake-png-bytes',
      })
    );

    expect(response.status).toBe(201);
    const data = await response.json();
    expect(data.applicationId).toMatch(/^charity_/);
    expect(data.application.status).toBe('pending');
    expect(data.application.organizationName).toBe('Delta Coast Trust');
    expect(data.application.logoUrl).toMatch(/^data:image\/png;base64,/);
    expect(data.application.onboarding.currentStep).toBe('eligibility_review');

    const listResponse = LIST_PARTNERS(new Request(PARTNERS_URL));
    const list = await listResponse.json();
    expect(list.count).toBe(1);
    expect(list.applications[0].id).toBe(data.applicationId);

    const singleResponse = LIST_PARTNERS(
      new Request(`${PARTNERS_URL}?applicationId=${encodeURIComponent(data.applicationId)}`)
    );
    expect((await singleResponse.json()).application.id).toBe(data.applicationId);
  });

  it('rejects missing fields, invalid emails and malformed JSON', async () => {
    const missingResponse = await SUBMIT_PARTNER(
      jsonRequest(PARTNERS_URL, { organizationName: 'Incomplete' })
    );
    expect(missingResponse.status).toBe(400);
    expect((await missingResponse.json()).missingFields).toEqual([
      'contactEmail',
      'registrationNumber',
      'mission',
    ]);

    const badEmailResponse = await SUBMIT_PARTNER(
      jsonRequest(PARTNERS_URL, { ...VALID_FORM_FIELDS, contactEmail: 'nope' })
    );
    expect(badEmailResponse.status).toBe(400);

    const badJsonResponse = await SUBMIT_PARTNER(
      new Request(PARTNERS_URL, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{',
      })
    );
    expect(badJsonResponse.status).toBe(400);
  });

  it('advances an application through onboarding and issues a charity code', async () => {
    const createResponse = await SUBMIT_PARTNER(jsonRequest(PARTNERS_URL, VALID_FORM_FIELDS));
    const created = await createResponse.json();
    const id = created.applicationId as string;
    const context = { params: Promise.resolve({ id }) };

    const patchResponse = await PATCH_PARTNER(
      jsonRequest(`${PARTNERS_URL}/${id}`, { status: 'approved' }, 'PATCH'),
      context
    );
    expect(patchResponse.status).toBe(200);
    const patched = await patchResponse.json();
    expect(patched.application.status).toBe('approved');
    expect(patched.application.charityCode).toBeTruthy();
    expect(patched.application.completedSteps).toBe(4);

    const getResponse = await GET_PARTNER(new Request(`${PARTNERS_URL}/${id}`), context);
    expect(getResponse.status).toBe(200);
    expect((await getResponse.json()).application.charityCode).toBe(
      patched.application.charityCode
    );

    const missingResponse = await GET_PARTNER(new Request(`${PARTNERS_URL}/missing`), {
      params: Promise.resolve({ id: 'missing' }),
    });
    expect(missingResponse.status).toBe(404);
  });

  it('serves a downloadable shared impact report for campaigns and partners', async () => {
    const campaignResponse = DOWNLOAD_REPORT(
      new Request(`${REPORT_URL}?campaign=mangrove-guardians-q3`)
    );
    expect(campaignResponse.status).toBe(200);
    expect(campaignResponse.headers.get('Content-Type')).toBe('text/csv; charset=utf-8');
    expect(campaignResponse.headers.get('Content-Disposition')).toBe(
      'attachment; filename="charity-impact-report-campaign-mangrove-guardians-q3.csv"'
    );
    const campaignCsv = await campaignResponse.text();
    expect(campaignCsv).toContain('MANGROVE-01');
    expect(campaignCsv).toContain('Niger Delta Coastal Trust');

    const partnerResponse = DOWNLOAD_REPORT(new Request(`${REPORT_URL}?partner=partner-acme`));
    expect(partnerResponse.status).toBe(200);
    expect(partnerResponse.headers.get('Content-Disposition')).toBe(
      'attachment; filename="charity-impact-report-partner-partner-acme.csv"'
    );
    const partnerCsv = await partnerResponse.text();
    expect(partnerCsv).toContain('Acme Foundation and Niger Delta Coastal Trust');

    expect(DOWNLOAD_REPORT(new Request(REPORT_URL)).status).toBe(400);
    expect(DOWNLOAD_REPORT(new Request(`${REPORT_URL}?campaign=unknown-campaign`)).status).toBe(
      404
    );
    expect(DOWNLOAD_REPORT(new Request(`${REPORT_URL}?partner=unknown-partner`)).status).toBe(404);
  });

  it('keeps the JSON apply endpoint working with the shared store', async () => {
    const response = await APPLY_JSON(
      jsonRequest('http://localhost/api/charity/apply', {
        organizationName: 'Green Future',
        contactName: 'Ama Obi',
        contactEmail: 'ama@greenfuture.org',
        registrationNumber: 'GF-1',
        country: 'Nigeria',
        mission: 'Plant trees with schools.',
        campaignSlug: 'mangrove-guardians-q3',
      })
    );
    expect(response.status).toBe(201);
    const data = await response.json();
    expect(data.application.id).toMatch(/^charity_/);
    expect(data.application.status).toBe('pending');
    expect(data.application.campaignSlug).toBe('mangrove-guardians-q3');

    const invalidResponse = await APPLY_JSON(
      jsonRequest('http://localhost/api/charity/apply', { organizationName: 'X' })
    );
    expect(invalidResponse.status).toBe(400);
    expect((await invalidResponse.json()).missingFields).toContain('contactName');

    const list = await (await LIST_APPLY()).json();
    expect(list.count).toBe(1);
  });
});
