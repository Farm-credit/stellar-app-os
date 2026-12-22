import { describe, it, expect } from 'vitest';
import {
  getVintageAssessment,
  filterByVintageRange,
  CORSIA_MAX_AGE_YEARS,
  SBTI_RECOMMENDED_MAX_AGE_YEARS,
} from '../vintageEligibility';

describe('getVintageAssessment', () => {
  const REF_YEAR = 2026;

  it('marks recent vintages within SBTi and CORSIA windows as eligible', () => {
    const assessment = getVintageAssessment(2024, REF_YEAR);

    expect(assessment.ageYears).toBe(2);
    expect(assessment.validityExpiryYear).toBe(2024 + CORSIA_MAX_AGE_YEARS);
    expect(assessment.remainingValidityYears).toBe(3);
    expect(assessment.remainingValidityLabel).toBe('3 yrs valid');
    expect(assessment.esgStatus).toBe('eligible');
    expect(assessment.corsiaEligible).toBe(true);
    expect(assessment.sbtiEligible).toBe(true);
    expect(assessment.badgeLabel).toBe('ESG Eligible');
  });

  it('marks aging vintages beyond SBTi but within CORSIA as caution', () => {
    const vintage = REF_YEAR - (SBTI_RECOMMENDED_MAX_AGE_YEARS + 1); // 2022
    const assessment = getVintageAssessment(vintage, REF_YEAR);

    expect(assessment.ageYears).toBe(4);
    expect(assessment.remainingValidityYears).toBe(1);
    expect(assessment.remainingValidityLabel).toBe('1 yr valid');
    expect(assessment.esgStatus).toBe('caution');
    expect(assessment.corsiaEligible).toBe(true);
    expect(assessment.sbtiEligible).toBe(false);
    expect(assessment.badgeLabel).toBe('Aging Vintage');
    expect(assessment.complianceNote).toContain('ESG Compliance Notice');
  });

  it('marks vintages at the exact CORSIA limit as expiring this year', () => {
    const vintage = REF_YEAR - CORSIA_MAX_AGE_YEARS; // 2021
    const assessment = getVintageAssessment(vintage, REF_YEAR);

    expect(assessment.remainingValidityYears).toBe(0);
    expect(assessment.remainingValidityLabel).toBe('Expires this year');
    expect(assessment.esgStatus).toBe('caution');
    expect(assessment.corsiaEligible).toBe(true);
    expect(assessment.sbtiEligible).toBe(false);
  });

  it('marks vintages older than CORSIA limit as ineligible with compliance warning', () => {
    const assessment = getVintageAssessment(2019, REF_YEAR);

    expect(assessment.ageYears).toBe(7);
    expect(assessment.remainingValidityYears).toBe(0);
    expect(assessment.remainingValidityLabel).toBe('Expired (2 yrs ago)');
    expect(assessment.esgStatus).toBe('ineligible');
    expect(assessment.corsiaEligible).toBe(false);
    expect(assessment.sbtiEligible).toBe(false);
    expect(assessment.badgeLabel).toBe('ESG Restricted');
    expect(assessment.complianceNote).toContain('ESG Compliance Warning');
  });

  it('clamps age to 0 for current or future vintages', () => {
    const assessment = getVintageAssessment(2026, REF_YEAR);
    expect(assessment.ageYears).toBe(0);
    expect(assessment.remainingValidityYears).toBe(CORSIA_MAX_AGE_YEARS);
    expect(assessment.esgStatus).toBe('eligible');
  });
});

describe('filterByVintageRange', () => {
  const listings = [
    { id: '1', vintageYear: 2021 },
    { id: '2', vintageYear: 2023 },
    { id: '3', vintageYear: 2024 },
    { id: '4', vintageYear: 2026 },
  ];

  it('returns all items when no bounds are set', () => {
    expect(filterByVintageRange(listings, null, null)).toHaveLength(4);
  });

  it('filters by minimum vintage year inclusively', () => {
    const result = filterByVintageRange(listings, 2023, null);
    expect(result.map((item) => item.id)).toEqual(['2', '3', '4']);
  });

  it('filters by maximum vintage year inclusively', () => {
    const result = filterByVintageRange(listings, null, 2023);
    expect(result.map((item) => item.id)).toEqual(['1', '2']);
  });

  it('filters by both min and max vintage year inclusively', () => {
    const result = filterByVintageRange(listings, 2023, 2024);
    expect(result.map((item) => item.id)).toEqual(['2', '3']);
  });
});
