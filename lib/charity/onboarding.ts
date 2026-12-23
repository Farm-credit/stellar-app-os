/**
 * Charity & NGO partnership portal onboarding stages (#1705).
 *
 * The steps mirror the onboarding timeline shown on the public charity portal
 * and drive the tracker on the partner dashboard.
 */

export type CharityApplicationStatus = 'pending' | 'approved' | 'rejected';

export const ONBOARDING_STEPS = [
  { key: 'application_received', label: 'Application received' },
  { key: 'eligibility_review', label: 'Eligibility review' },
  { key: 'onboarding_call', label: 'Onboarding call' },
  { key: 'charity_code_issued', label: 'Charity code issued' },
  { key: 'first_campaign_live', label: 'First campaign live' },
] as const;

export type OnboardingStepKey = (typeof ONBOARDING_STEPS)[number]['key'];

export type OnboardingStepStatus = 'complete' | 'current' | 'upcoming';

export interface OnboardingStep {
  key: OnboardingStepKey;
  label: string;
  status: OnboardingStepStatus;
}

export interface OnboardingProgress {
  /** Number of steps already completed (0 .. totalSteps). */
  completedSteps: number;
  totalSteps: number;
  /** The step the partner organisation is working on next, or null when done. */
  currentStep: OnboardingStepKey | null;
  steps: OnboardingStep[];
}

/**
 * Builds the onboarding tracker for an application from the number of steps
 * already completed. Steps before the count are complete, the step at the
 * count is current, and the rest are upcoming.
 */
export function buildOnboardingProgress(completedSteps: number): OnboardingProgress {
  const totalSteps = ONBOARDING_STEPS.length;
  const safeCount = Number.isFinite(completedSteps)
    ? Math.max(0, Math.min(totalSteps, Math.floor(completedSteps)))
    : 0;

  const steps: OnboardingStep[] = ONBOARDING_STEPS.map((step, index) => ({
    key: step.key,
    label: step.label,
    status: index < safeCount ? 'complete' : index === safeCount ? 'current' : 'upcoming',
  }));

  return {
    completedSteps: safeCount,
    totalSteps,
    currentStep: safeCount < totalSteps ? ONBOARDING_STEPS[safeCount].key : null,
    steps,
  };
}
