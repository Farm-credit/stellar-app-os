import { beforeEach, describe, expect, it } from 'vitest';
import {
  CHARITY_CAMPAIGNS,
  getCharityCampaign,
  getCharityCampaignByCode,
  getCharityCampaignsForCharity,
} from '@/lib/charity/data';
import { buildOnboardingProgress, ONBOARDING_STEPS } from '@/lib/charity/onboarding';
import {
  CharityApplicationError,
  getCharityApplication,
  listCharityApplications,
  resetCharityApplications,
  submitCharityApplication,
  updateCharityApplication,
} from '@/lib/charity/store';
import {
  getCharityPartnership,
  getCharityPartnershipByCode,
  listCharityPartnerships,
} from '@/lib/charityPartnership';
import {
  buildCampaignImpactReport,
  buildPartnerImpactReport,
  impactReportFilename,
  renderSharedImpactReportCsv,
} from '@/lib/charity/reports';

const NOW = new Date('2026-12-22T10:00:00.000Z');

const VALID_APPLICATION = {
  organizationName: 'Coastal Friends',
  contactEmail: 'hello@coastalfriends.org',
  registrationNumber: 'NG-12345',
  mission: 'Restore coastal forests with local communities.',
};

describe('charity & NGO partnership portal (#1705)', () => {
  beforeEach(() => {
    resetCharityApplications();
  });

  it('lists co-branded campaigns with charity logos, codes and descriptions', () => {
    expect(CHARITY_CAMPAIGNS.length).toBeGreaterThanOrEqual(2);

    for (const campaign of CHARITY_CAMPAIGNS) {
      expect(campaign.charityName.length).toBeGreaterThan(0);
      expect(campaign.charityCode.length).toBeGreaterThan(0);
      expect(campaign.charityLogoUrl).toMatch(/^\/charities\/.+\.svg$/);
      expect(campaign.description.length).toBeGreaterThan(0);
      expect(campaign.coBrandedTitle).toContain(campaign.charityName);
    }

    const mangrove = getCharityCampaign('mangrove-guardians-q3');
    expect(mangrove?.charityCode).toBe('MANGROVE-01');
    expect(getCharityCampaignByCode('mangrove-01')?.slug).toBe('mangrove-guardians-q3');
    expect(getCharityCampaignsForCharity('Niger Delta Coastal Trust').map((c) => c.slug)).toContain(
      'mangrove-guardians-q3'
    );
    expect(getCharityCampaign('missing-campaign')).toBeUndefined();
  });

  it('links partner organisations to charity partnerships', () => {
    const partnership = getCharityPartnership('partner-acme');
    expect(partnership?.charityName).toBe('Niger Delta Coastal Trust');
    expect(partnership?.logoUrl).toBe('/charities/niger-delta-coastal-trust.svg');
    expect(partnership?.campaignSlug).toBe('mangrove-guardians-q3');
    expect(partnership?.charityCode).toBe('MANGROVE-01');

    expect(getCharityPartnershipByCode('CLOUD-02')?.partnerId).toBe('partner-greenbank');
    expect(getCharityPartnership('niger-delta-coastal-trust')?.charityCode).toBe('MANGROVE-01');
    expect(getCharityPartnership('unknown-partner')).toBeUndefined();
    expect(listCharityPartnerships().length).toBeGreaterThanOrEqual(2);
  });

  it('submits a partner application and starts onboarding at step one', () => {
    const application = submitCharityApplication(
      { ...VALID_APPLICATION, organizationName: '  Coastal Friends  ' },
      NOW
    );

    expect(application.id).toMatch(/^charity_/);
    expect(application.organizationName).toBe('Coastal Friends');
    expect(application.status).toBe('pending');
    expect(application.completedSteps).toBe(1);
    expect(application.createdAt).toBe(NOW.toISOString());
    expect(getCharityApplication(application.id)).toEqual(application);
    expect(listCharityApplications()).toHaveLength(1);

    const progress = buildOnboardingProgress(application.completedSteps);
    expect(progress.steps[0].status).toBe('complete');
    expect(progress.steps[1].status).toBe('current');
    expect(progress.currentStep).toBe('eligibility_review');
  });

  it('validates required fields and the contact email format', () => {
    try {
      submitCharityApplication({ organizationName: 'X' }, NOW);
      throw new Error('expected validation error');
    } catch (error) {
      expect(error).toBeInstanceOf(CharityApplicationError);
      expect((error as CharityApplicationError).status).toBe(400);
      expect((error as CharityApplicationError).missingFields).toEqual([
        'contactEmail',
        'registrationNumber',
        'mission',
      ]);
    }

    expect(() =>
      submitCharityApplication({ ...VALID_APPLICATION, contactEmail: 'not-an-email' }, NOW)
    ).toThrowError('Invalid contactEmail format');
  });

  it('issues a charity code when an application is approved', () => {
    const application = submitCharityApplication(VALID_APPLICATION, NOW);
    const approved = updateCharityApplication(
      application.id,
      { status: 'approved' },
      new Date('2026-12-23T10:00:00.000Z')
    );

    expect(approved.status).toBe('approved');
    expect(approved.charityCode).toMatch(/^[A-Z0-9]+-[A-Z0-9]+$/);
    expect(approved.completedSteps).toBe(4);

    const progress = buildOnboardingProgress(approved.completedSteps);
    expect(progress.steps.slice(0, 4).every((step) => step.status === 'complete')).toBe(true);
    expect(progress.steps[4].status).toBe('current');
    expect(progress.currentStep).toBe('first_campaign_live');
  });

  it('tracks onboarding progress and rejects unknown applications', () => {
    expect(ONBOARDING_STEPS.map((step) => step.label)).toEqual([
      'Application received',
      'Eligibility review',
      'Onboarding call',
      'Charity code issued',
      'First campaign live',
    ]);
    expect(buildOnboardingProgress(0).currentStep).toBe('application_received');
    expect(buildOnboardingProgress(99).currentStep).toBeNull();

    const application = submitCharityApplication(VALID_APPLICATION, NOW);
    const advanced = updateCharityApplication(application.id, { completedSteps: 2 }, NOW);
    expect(advanced.completedSteps).toBe(2);

    const live = updateCharityApplication(application.id, { completedSteps: 5 }, NOW);
    expect(buildOnboardingProgress(live.completedSteps).currentStep).toBeNull();
    expect(live.charityCode).toBeTruthy();

    expect(() => updateCharityApplication('missing-id', { status: 'approved' }, NOW)).toThrowError(
      CharityApplicationError
    );
    expect(() =>
      updateCharityApplication(application.id, { completedSteps: 99 }, NOW)
    ).toThrowError('completedSteps must be between 0 and 5');
  });

  it('builds a shared campaign impact report with CSV download metadata', () => {
    const report = buildCampaignImpactReport('mangrove-guardians-q3', NOW);
    expect(report).toBeDefined();
    expect(report?.scope).toBe('campaign');
    expect(report?.charityCode).toBe('MANGROVE-01');
    expect(report?.charityName).toBe('Niger Delta Coastal Trust');

    const csv = renderSharedImpactReportCsv(report!);
    expect(csv).toContain('Shared Impact Report');
    expect(csv).toContain('MANGROVE-01');
    expect(csv).toContain('Niger Delta Coastal Trust');
    expect(csv).toContain('Trees planted');
    expect(impactReportFilename(report!)).toBe(
      'charity-impact-report-campaign-mangrove-guardians-q3.csv'
    );
    expect(buildCampaignImpactReport('does-not-exist', NOW)).toBeUndefined();
  });

  it('builds the same shared report for both partner and charity parties', () => {
    const report = buildPartnerImpactReport('partner-acme', NOW);
    expect(report).toBeDefined();
    expect(report?.scope).toBe('partner');
    expect(report?.partnerName).toBe('Acme Foundation');
    expect(report?.charityName).toBe('Niger Delta Coastal Trust');
    expect(report?.charityCode).toBe('MANGROVE-01');

    const csv = renderSharedImpactReportCsv(report!);
    expect(csv).toContain('Acme Foundation and Niger Delta Coastal Trust');
    expect(csv).toContain('Portfolio impact');
    expect(csv).toContain('Branded projects');
    expect(csv).toContain('MANGROVE-01');
    expect(impactReportFilename(report!)).toBe('charity-impact-report-partner-partner-acme.csv');
    expect(buildPartnerImpactReport('unknown-partner', NOW)).toBeUndefined();
  });

  it('quotes CSV fields that contain commas or quotes', () => {
    const report = buildCampaignImpactReport('mangrove-guardians-q3', NOW)!;
    const csv = renderSharedImpactReportCsv({ ...report, title: 'Report, "shared"' });
    expect(csv).toContain('"Report, ""shared"""');
  });
});
