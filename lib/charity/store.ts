/**
 * Charity & NGO partnership applications and onboarding state (#1705).
 *
 * Follows the repo's in-memory store pattern used by other partner-facing
 * portals: applications are validated centrally and onboarding progress is
 * derived from the shared step definitions.
 */

import { ONBOARDING_STEPS, type CharityApplicationStatus } from '@/lib/charity/onboarding';

export interface CharityApplicationInput {
  organizationName: string;
  contactName?: string;
  contactEmail: string;
  contactPhone?: string;
  website?: string;
  registrationNumber: string;
  country?: string;
  mission: string;
  campaignSlug?: string;
  logoUrl?: string;
}

/** Draft payload accepted from forms and API callers before validation. */
export type CharityApplicationDraft = {
  [K in keyof CharityApplicationInput]?: unknown;
};

export interface CharityApplication {
  id: string;
  organizationName: string;
  contactName?: string;
  contactEmail: string;
  contactPhone?: string;
  website?: string;
  registrationNumber: string;
  country?: string;
  mission: string;
  campaignSlug?: string;
  logoUrl?: string;
  status: CharityApplicationStatus;
  /** Number of onboarding steps completed so far. */
  completedSteps: number;
  charityCode?: string;
  createdAt: string;
  updatedAt: string;
}

export interface CharityApplicationUpdate {
  status?: CharityApplicationStatus;
  completedSteps?: number;
}

export const CHARITY_APPLICATION_STATUSES: readonly CharityApplicationStatus[] = [
  'pending',
  'approved',
  'rejected',
];

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_LOGO_LENGTH = 4_000_000;
const APPLICATIONS = new Map<string, CharityApplication>();
let sequence = 0;

export class CharityApplicationError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 404 | 409 = 400,
    readonly missingFields: string[] = []
  ) {
    super(message);
    this.name = 'CharityApplicationError';
  }
}

function readText(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function readOptionalText(value: unknown): string | undefined {
  const text = readText(value);
  return text.length > 0 ? text : undefined;
}

export function isValidCharityEmail(email: string): boolean {
  return EMAIL_PATTERN.test(email.trim());
}

function generateApplicationId(now: Date): string {
  sequence += 1;
  const random = Math.random().toString(36).slice(2, 6);
  return `charity_${now.getTime()}_${sequence.toString(36)}${random}`;
}

function generateCharityCode(organizationName: string, applicationId: string): string {
  const stem =
    organizationName
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '')
      .slice(0, 10) || 'CHARITY';
  const suffix =
    applicationId
      .replace(/[^A-Za-z0-9]/g, '')
      .slice(-4)
      .toUpperCase() || '0001';
  return `${stem}-${suffix}`;
}

/**
 * Validates and stores a new partner application. New applications start as
 * pending with the first onboarding step ("Application received") complete.
 */
export function submitCharityApplication(
  draft: CharityApplicationDraft,
  now: Date = new Date()
): CharityApplication {
  const organizationName = readText(draft.organizationName);
  const contactEmail = readText(draft.contactEmail);
  const registrationNumber = readText(draft.registrationNumber);
  const mission = readText(draft.mission);

  const missingFields: string[] = [];
  if (!organizationName) missingFields.push('organizationName');
  if (!contactEmail) missingFields.push('contactEmail');
  if (!registrationNumber) missingFields.push('registrationNumber');
  if (!mission) missingFields.push('mission');

  if (missingFields.length > 0) {
    throw new CharityApplicationError('Missing required fields', 400, missingFields);
  }

  if (!isValidCharityEmail(contactEmail)) {
    throw new CharityApplicationError('Invalid contactEmail format', 400);
  }

  const logoUrl = readOptionalText(draft.logoUrl);
  if (logoUrl && logoUrl.length > MAX_LOGO_LENGTH) {
    throw new CharityApplicationError('Logo is too large', 400);
  }

  const application: CharityApplication = {
    id: generateApplicationId(now),
    organizationName,
    contactName: readOptionalText(draft.contactName),
    contactEmail,
    contactPhone: readOptionalText(draft.contactPhone),
    website: readOptionalText(draft.website),
    registrationNumber,
    country: readOptionalText(draft.country),
    mission,
    campaignSlug: readOptionalText(draft.campaignSlug),
    logoUrl,
    status: 'pending',
    completedSteps: 1,
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
  };

  APPLICATIONS.set(application.id, application);
  return application;
}

export function listCharityApplications(): CharityApplication[] {
  return [...APPLICATIONS.values()];
}

export function getCharityApplication(id: string): CharityApplication | undefined {
  return APPLICATIONS.get(id);
}

/**
 * Advances an application through onboarding or records a review outcome.
 * Approving an application issues a charity code and completes the
 * "Charity code issued" onboarding step.
 */
export function updateCharityApplication(
  id: string,
  update: CharityApplicationUpdate,
  now: Date = new Date()
): CharityApplication {
  const existing = APPLICATIONS.get(id);
  if (!existing) {
    throw new CharityApplicationError(`Charity application ${id} not found`, 404);
  }

  let status = existing.status;
  if (update.status !== undefined) {
    if (!CHARITY_APPLICATION_STATUSES.includes(update.status)) {
      throw new CharityApplicationError(
        `status must be one of ${CHARITY_APPLICATION_STATUSES.join(', ')}`,
        400
      );
    }
    status = update.status;
  }

  let completedSteps = existing.completedSteps;
  if (update.completedSteps !== undefined) {
    if (!Number.isInteger(update.completedSteps)) {
      throw new CharityApplicationError('completedSteps must be a whole number', 400);
    }
    if (update.completedSteps < 0 || update.completedSteps > ONBOARDING_STEPS.length) {
      throw new CharityApplicationError(
        `completedSteps must be between 0 and ${ONBOARDING_STEPS.length}`,
        400
      );
    }
    completedSteps = update.completedSteps;
  } else if (status === 'approved') {
    completedSteps = Math.max(completedSteps, 4);
  }

  const charityCode =
    existing.charityCode ??
    (status === 'approved' || completedSteps >= 4
      ? generateCharityCode(existing.organizationName, existing.id)
      : undefined);

  const updated: CharityApplication = {
    ...existing,
    status,
    completedSteps,
    charityCode,
    updatedAt: now.toISOString(),
  };

  APPLICATIONS.set(id, updated);
  return updated;
}

/** Test helper: forget every submitted application. */
export function resetCharityApplications(): void {
  APPLICATIONS.clear();
  sequence = 0;
}
