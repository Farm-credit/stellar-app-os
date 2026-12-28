/**
 * Carbon Credit Vintage Aging & ESG Eligibility Utilities
 *
 * Evaluates carbon credit vintage years against common ESG frameworks
 * (CORSIA and SBTi) to determine remaining validity windows and
 * retirement compliance notes.
 */

export const CORSIA_MAX_AGE_YEARS = 5;
export const SBTI_RECOMMENDED_MAX_AGE_YEARS = 3;

export type EsgEligibilityStatus = 'eligible' | 'caution' | 'ineligible';

export interface VintageAssessment {
  vintageYear: number;
  referenceYear: number;
  ageYears: number;
  validityExpiryYear: number;
  remainingValidityYears: number;
  remainingValidityLabel: string;
  esgStatus: EsgEligibilityStatus;
  corsiaEligible: boolean;
  sbtiEligible: boolean;
  badgeLabel: string;
  complianceNote: string;
}

/**
 * Assesses a carbon credit's vintage year against CORSIA (5-year window)
 * and SBTi (3-year recommended window) age limits.
 */
export function getVintageAssessment(
  vintageYear: number,
  referenceYear: number = new Date().getFullYear()
): VintageAssessment {
  const ageYears = Math.max(0, referenceYear - vintageYear);
  const validityExpiryYear = vintageYear + CORSIA_MAX_AGE_YEARS;
  const remainingValidityYears = Math.max(0, validityExpiryYear - referenceYear);

  const corsiaEligible = ageYears <= CORSIA_MAX_AGE_YEARS;
  const sbtiEligible = ageYears <= SBTI_RECOMMENDED_MAX_AGE_YEARS;

  let remainingValidityLabel: string;
  if (validityExpiryYear < referenceYear) {
    const expiredYears = referenceYear - validityExpiryYear;
    remainingValidityLabel = `Expired (${expiredYears} ${expiredYears === 1 ? 'yr' : 'yrs'} ago)`;
  } else if (remainingValidityYears === 0) {
    remainingValidityLabel = 'Expires this year';
  } else {
    remainingValidityLabel = `${remainingValidityYears} ${remainingValidityYears === 1 ? 'yr' : 'yrs'} valid`;
  }

  let esgStatus: EsgEligibilityStatus;
  let badgeLabel: string;
  let complianceNote: string;

  if (sbtiEligible) {
    esgStatus = 'eligible';
    badgeLabel = 'ESG Eligible';
    complianceNote = `Vintage ${vintageYear} meets both CORSIA (${CORSIA_MAX_AGE_YEARS}-year) and SBTi (${SBTI_RECOMMENDED_MAX_AGE_YEARS}-year) eligibility criteria. Valid through ${validityExpiryYear}.`;
  } else if (corsiaEligible) {
    esgStatus = 'caution';
    badgeLabel = 'Aging Vintage';
    complianceNote = `ESG Compliance Notice: Vintage ${vintageYear} is ${ageYears} years old. It remains within the CORSIA ${CORSIA_MAX_AGE_YEARS}-year window (valid through ${validityExpiryYear}) but exceeds the recommended SBTi ${SBTI_RECOMMENDED_MAX_AGE_YEARS}-year freshness guideline. Verify corporate ESG disclosure rules before retiring.`;
  } else {
    esgStatus = 'ineligible';
    badgeLabel = 'ESG Restricted';
    complianceNote = `ESG Compliance Warning: Vintage ${vintageYear} is ${ageYears} years old and exceeds both CORSIA (${CORSIA_MAX_AGE_YEARS}-year) and SBTi (${SBTI_RECOMMENDED_MAX_AGE_YEARS}-year) age limits. Retiring this batch may not qualify for regulated CORSIA or SBTi net-zero claims.`;
  }

  return {
    vintageYear,
    referenceYear,
    ageYears,
    validityExpiryYear,
    remainingValidityYears,
    remainingValidityLabel,
    esgStatus,
    corsiaEligible,
    sbtiEligible,
    badgeLabel,
    complianceNote,
  };
}

/**
 * Filters an array of items with a `vintageYear` property by an optional
 * inclusive [minYear, maxYear] range.
 */
export function filterByVintageRange<T extends { vintageYear: number }>(
  items: T[],
  minYear: number | null,
  maxYear: number | null
): T[] {
  if (minYear === null && maxYear === null) {
    return items;
  }

  return items.filter((item) => {
    if (minYear !== null && item.vintageYear < minYear) {
      return false;
    }
    if (maxYear !== null && item.vintageYear > maxYear) {
      return false;
    }
    return true;
  });
}
