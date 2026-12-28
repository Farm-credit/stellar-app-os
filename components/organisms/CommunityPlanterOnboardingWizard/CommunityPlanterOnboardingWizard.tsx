'use client';

import React, { useMemo, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  Building2,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  GraduationCap,
  Home,
  Loader2,
  MapPin,
  ShieldCheck,
  Sprout,
  Users,
} from 'lucide-react';
import { Button } from '@/components/atoms/Button';
import { Input } from '@/components/atoms/Input';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/molecules/Card';

/**
 * Onboarding wizard for non-farmer community planters (issue #1912):
 * urban gardeners, schools, youth groups and community organisations that
 * take part in urban reforestation.
 */

export type CommunityStewardType =
  'urban-gardener' | 'school' | 'youth-group' | 'community-organisation';

interface FormValues {
  stewardType: CommunityStewardType | '';
  fullName: string;
  email: string;
  phone: string;
  organisation: string;
  city: string;
  country: string;
  siteName: string;
  siteType: string;
  treeCount: string;
  gpsCoordinates: string;
  landPermission: boolean;
  supervisionConfirmed: boolean;
  consent: boolean;
}

type FormErrors = Partial<Record<keyof FormValues, string>>;

const STEWARD_OPTIONS: {
  value: CommunityStewardType;
  label: string;
  description: string;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  {
    value: 'urban-gardener',
    label: 'Urban gardener',
    description: 'An individual steward planting on balconies, rooftops or shared plots.',
    icon: Home,
  },
  {
    value: 'school',
    label: 'School',
    description: 'A school running a garden or tree-planting club with its learners.',
    icon: GraduationCap,
  },
  {
    value: 'youth-group',
    label: 'Youth group',
    description: 'A youth club or scout group planting with supervised young people.',
    icon: Users,
  },
  {
    value: 'community-organisation',
    label: 'Community organisation',
    description: 'A neighbourhood association, faith group or local non-profit.',
    icon: Building2,
  },
];

const SITE_TYPES = [
  { value: 'community-garden', label: 'Community garden' },
  { value: 'school-grounds', label: 'School grounds' },
  { value: 'rooftop', label: 'Rooftop or balcony' },
  { value: 'streetside', label: 'Streetside or pavement' },
  { value: 'public-park', label: 'Public park' },
  { value: 'other', label: 'Other urban site' },
];

const steps = [
  {
    id: 'steward',
    title: 'Steward type',
    description: 'Tell us what kind of community planter you are.',
  },
  {
    id: 'contact',
    title: 'Contact details',
    description: 'Share who we should contact about this planting site.',
  },
  {
    id: 'site',
    title: 'Planting site',
    description: 'Describe the urban site and confirm you may plant there.',
  },
  {
    id: 'review',
    title: 'Review & consent',
    description: 'Check the details and send your profile for review.',
  },
] as const;

const initialValues: FormValues = {
  stewardType: '',
  fullName: '',
  email: '',
  phone: '',
  organisation: '',
  city: '',
  country: '',
  siteName: '',
  siteType: '',
  treeCount: '',
  gpsCoordinates: '',
  landPermission: false,
  supervisionConfirmed: false,
  consent: false,
};

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function organisationLabel(stewardType: FormValues['stewardType']): string {
  switch (stewardType) {
    case 'school':
      return 'School name';
    case 'youth-group':
      return 'Group name';
    case 'community-organisation':
      return 'Organisation name';
    default:
      return 'Group or organisation name (optional)';
  }
}

export function validateCommunityPlanterStep(stepIndex: number, values: FormValues): FormErrors {
  const errors: FormErrors = {};

  if (stepIndex === 0) {
    if (!values.stewardType) {
      errors.stewardType = 'Please choose the steward type that fits you best.';
    }
  }

  if (stepIndex === 1) {
    if (values.fullName.trim().length < 2) {
      errors.fullName = 'Please enter the name of the contact person.';
    }
    if (!EMAIL_PATTERN.test(values.email.trim())) {
      errors.email = 'Enter a valid email address, for example name@example.org.';
    }
    if (values.phone.trim().length < 7) {
      errors.phone = 'Please enter a phone number we can reach you on.';
    }
    if (values.stewardType !== 'urban-gardener' && !values.organisation.trim()) {
      errors.organisation = 'Schools, youth groups and organisations must give their name.';
    }
    if (!values.city.trim()) {
      errors.city = 'Please enter the city or town.';
    }
    if (!values.country.trim()) {
      errors.country = 'Please enter the country.';
    }
  }

  if (stepIndex === 2) {
    if (!values.siteName.trim()) {
      errors.siteName = 'Give the site a short name so verifiers can find it.';
    }
    if (!values.siteType) {
      errors.siteType = 'Choose the type of urban planting site.';
    }
    const treeCount = Number(values.treeCount);
    if (!values.treeCount.trim() || !Number.isInteger(treeCount) || treeCount < 1) {
      errors.treeCount = 'Enter how many trees you plan to plant (a whole number above zero).';
    } else if (treeCount > 10000) {
      errors.treeCount = 'For more than 10,000 trees, please contact the partnerships team.';
    }
    if (!values.landPermission) {
      errors.landPermission = 'Confirm that you have permission to plant on this site.';
    }
  }

  if (stepIndex === 3) {
    if (values.stewardType === 'youth-group' && !values.supervisionConfirmed) {
      errors.supervisionConfirmed = 'Confirm that an adult will supervise the young planters.';
    }
    if (!values.consent) {
      errors.consent = 'Consent is required before the profile can be reviewed.';
    }
  }

  return errors;
}

class CommunityWizardErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { hasError: boolean; error: Error | null }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, error };
  }

  render() {
    if (this.state.hasError) {
      return (
        <Card className="border-destructive/50 bg-destructive/5">
          <CardHeader>
            <CardTitle>We could not load the community onboarding flow.</CardTitle>
            <CardDescription>
              Please refresh the page and try again. If the problem continues, contact support.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <p className="text-sm text-muted-foreground">{this.state.error?.message}</p>
          </CardContent>
        </Card>
      );
    }

    return this.props.children;
  }
}

export function CommunityPlanterOnboardingWizard() {
  const [stepIndex, setStepIndex] = useState(0);
  const [values, setValues] = useState<FormValues>(initialValues);
  const [errors, setErrors] = useState<FormErrors>({});
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isComplete, setIsComplete] = useState(false);
  const [statusMessage, setStatusMessage] = useState('');

  const activeStep = steps[stepIndex];
  const progressPercent = useMemo(() => ((stepIndex + 1) / steps.length) * 100, [stepIndex]);

  function handleFieldChange<K extends keyof FormValues>(field: K, value: FormValues[K]) {
    setValues((current) => ({ ...current, [field]: value }));
    setErrors((current) => ({ ...current, [field]: undefined }));
    setStatusMessage('');
    setIsComplete(false);
  }

  function handleNext() {
    const nextErrors = validateCommunityPlanterStep(stepIndex, values);
    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors);
      setStatusMessage('Please complete the highlighted fields before continuing.');
      return;
    }

    setErrors({});
    setStepIndex((current) => Math.min(current + 1, steps.length - 1));
    setStatusMessage('');
  }

  function handleBack() {
    setStepIndex((current) => Math.max(current - 1, 0));
    setErrors({});
    setStatusMessage('');
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const nextErrors = validateCommunityPlanterStep(stepIndex, values);
    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors);
      setStatusMessage('Please resolve the highlighted fields before submitting.');
      return;
    }

    setIsSubmitting(true);
    setStatusMessage('Sending your community planter profile for review...');

    try {
      await new Promise((resolve) => window.setTimeout(resolve, 600));
      setIsComplete(true);
      setStatusMessage('Community planter profile ready for review');
    } catch (error) {
      console.error('[community-onboarding] Could not submit the profile:', error);
      setStatusMessage('We could not save the onboarding request. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  }

  function renderFieldError(field: keyof FormValues) {
    const message = errors[field];
    if (!message) return null;
    return (
      <p id={`${field}-error`} className="text-sm text-destructive">
        {message}
      </p>
    );
  }

  function renderStewardStep() {
    return (
      <fieldset className="space-y-3">
        <legend className="sr-only">Steward type</legend>
        <div className="grid gap-3 sm:grid-cols-2">
          {STEWARD_OPTIONS.map((option) => {
            const Icon = option.icon;
            const isSelected = values.stewardType === option.value;
            return (
              <label
                key={option.value}
                className={`flex cursor-pointer items-start gap-3 rounded-2xl border p-4 transition ${
                  isSelected
                    ? 'border-stellar-blue bg-stellar-blue/5 ring-2 ring-stellar-blue/30'
                    : 'border-border/70 bg-card/80 hover:border-stellar-blue/40'
                }`}
              >
                <input
                  type="radio"
                  name="stewardType"
                  value={option.value}
                  checked={isSelected}
                  onChange={() => handleFieldChange('stewardType', option.value)}
                  className="mt-1 h-4 w-4 text-stellar-blue focus:ring-stellar-blue"
                  aria-describedby={
                    errors.stewardType ? 'stewardType-error' : `steward-${option.value}-hint`
                  }
                />
                <span className="space-y-1">
                  <span className="flex items-center gap-2 font-semibold text-foreground">
                    <Icon className="h-4 w-4 text-stellar-blue" aria-hidden="true" />
                    {option.label}
                  </span>
                  <span
                    id={`steward-${option.value}-hint`}
                    className="block text-xs leading-5 text-muted-foreground"
                  >
                    {option.description}
                  </span>
                </span>
              </label>
            );
          })}
        </div>
        {renderFieldError('stewardType')}
      </fieldset>
    );
  }

  function renderContactStep() {
    return (
      <div className="grid gap-4 md:grid-cols-2">
        <div className="space-y-2 md:col-span-2">
          <label htmlFor="community-full-name" className="text-sm font-medium text-foreground">
            Contact person
          </label>
          <Input
            id="community-full-name"
            name="fullName"
            autoComplete="name"
            value={values.fullName}
            onChange={(event: ChangeEvent<HTMLInputElement>) =>
              handleFieldChange('fullName', event.target.value)
            }
            placeholder="Amara Diallo"
            aria-invalid={Boolean(errors.fullName)}
            aria-describedby={errors.fullName ? 'fullName-error' : undefined}
            variant={errors.fullName ? 'destructive' : 'primary'}
          />
          {renderFieldError('fullName')}
        </div>

        <div className="space-y-2">
          <label htmlFor="community-email" className="text-sm font-medium text-foreground">
            Email address
          </label>
          <Input
            id="community-email"
            name="email"
            type="email"
            autoComplete="email"
            value={values.email}
            onChange={(event: ChangeEvent<HTMLInputElement>) =>
              handleFieldChange('email', event.target.value)
            }
            placeholder="amara@example.org"
            aria-invalid={Boolean(errors.email)}
            aria-describedby={errors.email ? 'email-error' : undefined}
            variant={errors.email ? 'destructive' : 'primary'}
          />
          {renderFieldError('email')}
        </div>

        <div className="space-y-2">
          <label htmlFor="community-phone" className="text-sm font-medium text-foreground">
            Phone number
          </label>
          <Input
            id="community-phone"
            name="phone"
            type="tel"
            autoComplete="tel"
            value={values.phone}
            onChange={(event: ChangeEvent<HTMLInputElement>) =>
              handleFieldChange('phone', event.target.value)
            }
            placeholder="254712345678"
            aria-invalid={Boolean(errors.phone)}
            aria-describedby={errors.phone ? 'phone-error' : undefined}
            variant={errors.phone ? 'destructive' : 'primary'}
          />
          {renderFieldError('phone')}
        </div>

        <div className="space-y-2 md:col-span-2">
          <label htmlFor="community-organisation" className="text-sm font-medium text-foreground">
            {organisationLabel(values.stewardType)}
          </label>
          <Input
            id="community-organisation"
            name="organisation"
            autoComplete="organization"
            value={values.organisation}
            onChange={(event: ChangeEvent<HTMLInputElement>) =>
              handleFieldChange('organisation', event.target.value)
            }
            placeholder="Green Roots Primary School"
            aria-invalid={Boolean(errors.organisation)}
            aria-describedby={errors.organisation ? 'organisation-error' : undefined}
            variant={errors.organisation ? 'destructive' : 'primary'}
          />
          {renderFieldError('organisation')}
        </div>

        <div className="space-y-2">
          <label htmlFor="community-city" className="text-sm font-medium text-foreground">
            City or town
          </label>
          <Input
            id="community-city"
            name="city"
            autoComplete="address-level2"
            value={values.city}
            onChange={(event: ChangeEvent<HTMLInputElement>) =>
              handleFieldChange('city', event.target.value)
            }
            placeholder="Nairobi"
            aria-invalid={Boolean(errors.city)}
            aria-describedby={errors.city ? 'city-error' : undefined}
            variant={errors.city ? 'destructive' : 'primary'}
          />
          {renderFieldError('city')}
        </div>

        <div className="space-y-2">
          <label htmlFor="community-country" className="text-sm font-medium text-foreground">
            Country
          </label>
          <Input
            id="community-country"
            name="country"
            autoComplete="country-name"
            value={values.country}
            onChange={(event: ChangeEvent<HTMLInputElement>) =>
              handleFieldChange('country', event.target.value)
            }
            placeholder="Kenya"
            aria-invalid={Boolean(errors.country)}
            aria-describedby={errors.country ? 'country-error' : undefined}
            variant={errors.country ? 'destructive' : 'primary'}
          />
          {renderFieldError('country')}
        </div>
      </div>
    );
  }

  function renderSiteStep() {
    return (
      <div className="grid gap-4 md:grid-cols-2">
        <div className="space-y-2 md:col-span-2">
          <label htmlFor="community-site-name" className="text-sm font-medium text-foreground">
            Site name
          </label>
          <Input
            id="community-site-name"
            name="siteName"
            value={values.siteName}
            onChange={(event: ChangeEvent<HTMLInputElement>) =>
              handleFieldChange('siteName', event.target.value)
            }
            placeholder="Kilimani Community Garden"
            aria-invalid={Boolean(errors.siteName)}
            aria-describedby={errors.siteName ? 'siteName-error' : undefined}
            variant={errors.siteName ? 'destructive' : 'primary'}
          />
          {renderFieldError('siteName')}
        </div>

        <div className="space-y-2">
          <label htmlFor="community-site-type" className="text-sm font-medium text-foreground">
            Site type
          </label>
          <select
            id="community-site-type"
            name="siteType"
            value={values.siteType}
            onChange={(event: ChangeEvent<HTMLSelectElement>) =>
              handleFieldChange('siteType', event.target.value)
            }
            aria-invalid={Boolean(errors.siteType)}
            aria-describedby={errors.siteType ? 'siteType-error' : undefined}
            className="w-full rounded-xl border border-input bg-background px-3 py-2 text-sm shadow-sm transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-stellar-blue/50"
          >
            <option value="">Select a site type</option>
            {SITE_TYPES.map((site) => (
              <option key={site.value} value={site.value}>
                {site.label}
              </option>
            ))}
          </select>
          {renderFieldError('siteType')}
        </div>

        <div className="space-y-2">
          <label htmlFor="community-tree-count" className="text-sm font-medium text-foreground">
            Planned trees
          </label>
          <Input
            id="community-tree-count"
            name="treeCount"
            type="number"
            min={1}
            inputMode="numeric"
            value={values.treeCount}
            onChange={(event: ChangeEvent<HTMLInputElement>) =>
              handleFieldChange('treeCount', event.target.value)
            }
            placeholder="25"
            aria-invalid={Boolean(errors.treeCount)}
            aria-describedby={errors.treeCount ? 'treeCount-error' : undefined}
            variant={errors.treeCount ? 'destructive' : 'primary'}
          />
          {renderFieldError('treeCount')}
        </div>

        <div className="space-y-2 md:col-span-2">
          <label htmlFor="community-gps" className="text-sm font-medium text-foreground">
            GPS coordinates{' '}
            <span className="text-xs font-normal text-muted-foreground">(optional)</span>
          </label>
          <Input
            id="community-gps"
            name="gpsCoordinates"
            value={values.gpsCoordinates}
            onChange={(event: ChangeEvent<HTMLInputElement>) =>
              handleFieldChange('gpsCoordinates', event.target.value)
            }
            placeholder="-1.286,36.817"
            aria-describedby="community-gps-hint"
            variant="primary"
          />
          <p id="community-gps-hint" className="text-xs text-muted-foreground">
            You can add the exact position later when you capture your first planting photo.
          </p>
        </div>

        <label className="flex items-start gap-3 rounded-xl border border-border/70 bg-muted/40 p-3 text-sm text-foreground md:col-span-2">
          <input
            type="checkbox"
            checked={values.landPermission}
            onChange={(event) => handleFieldChange('landPermission', event.target.checked)}
            className="mt-1 h-4 w-4 rounded border-stellar-blue text-stellar-blue focus:ring-stellar-blue"
            aria-invalid={Boolean(errors.landPermission)}
            aria-describedby={errors.landPermission ? 'landPermission-error' : undefined}
          />
          <span>
            I confirm that I have permission to plant on this site, or that it is public land where
            planting is allowed.
          </span>
        </label>
        {renderFieldError('landPermission')}
      </div>
    );
  }

  function renderReviewStep() {
    const stewardLabel =
      STEWARD_OPTIONS.find((option) => option.value === values.stewardType)?.label ??
      'Not selected';
    const siteLabel = SITE_TYPES.find((site) => site.value === values.siteType)?.label;

    return (
      <div className="space-y-5">
        <div className="rounded-2xl border border-stellar-blue/20 bg-stellar-blue/5 p-4">
          <div className="flex items-center gap-3">
            <div className="rounded-full bg-stellar-blue/15 p-2 text-stellar-blue">
              <ShieldCheck className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <p className="font-semibold text-foreground">A quick review before submission</p>
              <p className="text-sm text-muted-foreground">
                A community verifier will check the site details before planting starts.
              </p>
            </div>
          </div>
        </div>

        <div className="rounded-2xl border border-border/70 bg-card/80 p-4">
          <dl className="grid gap-3 text-sm md:grid-cols-2">
            <div>
              <dt className="font-medium text-muted-foreground">Steward type</dt>
              <dd className="mt-1 text-foreground">{stewardLabel}</dd>
            </div>
            <div>
              <dt className="font-medium text-muted-foreground">Contact</dt>
              <dd className="mt-1 text-foreground">{values.fullName || 'Not provided'}</dd>
            </div>
            <div>
              <dt className="font-medium text-muted-foreground">School or organisation</dt>
              <dd className="mt-1 text-foreground">{values.organisation || 'Not provided'}</dd>
            </div>
            <div>
              <dt className="font-medium text-muted-foreground">City</dt>
              <dd className="mt-1 text-foreground">
                {[values.city, values.country].filter(Boolean).join(', ') || 'Not provided'}
              </dd>
            </div>
            <div>
              <dt className="font-medium text-muted-foreground">Planting site</dt>
              <dd className="mt-1 text-foreground">{values.siteName || 'Not provided'}</dd>
            </div>
            <div>
              <dt className="font-medium text-muted-foreground">Site type</dt>
              <dd className="mt-1 text-foreground">{siteLabel ?? 'Not provided'}</dd>
            </div>
            <div>
              <dt className="font-medium text-muted-foreground">Planned trees</dt>
              <dd className="mt-1 text-foreground">{values.treeCount || 'Not provided'}</dd>
            </div>
            <div>
              <dt className="font-medium text-muted-foreground">GPS coordinates</dt>
              <dd className="mt-1 text-foreground">{values.gpsCoordinates || 'Add later'}</dd>
            </div>
          </dl>
        </div>

        {values.stewardType === 'youth-group' ? (
          <label className="flex items-start gap-3 rounded-xl border border-border/70 bg-muted/40 p-3 text-sm text-foreground">
            <input
              type="checkbox"
              checked={values.supervisionConfirmed}
              onChange={(event) => handleFieldChange('supervisionConfirmed', event.target.checked)}
              className="mt-1 h-4 w-4 rounded border-stellar-blue text-stellar-blue focus:ring-stellar-blue"
              aria-invalid={Boolean(errors.supervisionConfirmed)}
              aria-describedby={
                errors.supervisionConfirmed ? 'supervisionConfirmed-error' : undefined
              }
            />
            <span>
              I confirm that an adult supervisor will be present for every planting activity with
              young people.
            </span>
          </label>
        ) : null}
        {renderFieldError('supervisionConfirmed')}

        <label className="flex items-start gap-3 rounded-xl border border-border/70 bg-muted/40 p-3 text-sm text-foreground">
          <input
            type="checkbox"
            checked={values.consent}
            onChange={(event) => handleFieldChange('consent', event.target.checked)}
            className="mt-1 h-4 w-4 rounded border-stellar-blue text-stellar-blue focus:ring-stellar-blue"
            aria-invalid={Boolean(errors.consent)}
            aria-describedby={errors.consent ? 'consent-error' : undefined}
          />
          <span>
            I confirm that these details are accurate, and I agree to the steward terms and the
            verification rules for community planting.
          </span>
        </label>
        {renderFieldError('consent')}
      </div>
    );
  }

  return (
    <CommunityWizardErrorBoundary>
      <div className="w-full rounded-[2rem] border border-white/20 bg-gradient-to-br from-white via-emerald-50/60 to-slate-100 p-4 shadow-2xl shadow-slate-900/10 backdrop-blur-xl dark:from-slate-900 dark:via-slate-950/80 dark:to-slate-900 sm:p-6 lg:p-8">
        <div className="grid gap-6 lg:grid-cols-[1.1fr_0.9fr]">
          <section className="rounded-[1.5rem] border border-emerald-400/10 bg-slate-950 px-5 py-6 text-white shadow-xl sm:px-6">
            <div className="flex items-center gap-3">
              <div className="rounded-full bg-white/10 p-2">
                <Sprout className="h-5 w-5 text-emerald-300" aria-hidden="true" />
              </div>
              <div>
                <p className="text-sm font-semibold uppercase tracking-[0.24em] text-emerald-300">
                  Community planter onboarding
                </p>
                <h1 className="text-2xl font-semibold sm:text-3xl">
                  Welcome to the community planter onboarding wizard
                </h1>
              </div>
            </div>

            <p className="mt-4 max-w-xl text-sm leading-7 text-slate-300">
              Register an urban planting site in a few guided steps. This flow is made for urban
              gardeners, schools, youth groups and community organisations taking part in urban
              reforestation.
            </p>

            <div className="mt-6 rounded-2xl border border-white/10 bg-white/10 p-4 text-sm text-slate-200">
              <div className="mb-4 flex items-center justify-between">
                <span className="font-medium">Progress</span>
                <span>{Math.round(progressPercent)}%</span>
              </div>
              <div
                className="h-2 rounded-full bg-white/15"
                role="progressbar"
                aria-label="Onboarding progress"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(progressPercent)}
              >
                <div
                  className="h-2 rounded-full bg-gradient-to-r from-emerald-300 to-stellar-blue"
                  style={{ width: `${progressPercent}%` }}
                />
              </div>

              <ol className="mt-5 space-y-3">
                {steps.map((step, index) => {
                  const isActive = stepIndex === index;
                  const isDone = stepIndex > index;
                  return (
                    <li key={step.id} className="flex items-start gap-3">
                      <div
                        className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full border ${
                          isDone
                            ? 'border-emerald-400 bg-emerald-400 text-slate-950'
                            : isActive
                              ? 'border-emerald-300 bg-emerald-300/20 text-emerald-200'
                              : 'border-white/20 bg-white/10 text-slate-300'
                        }`}
                      >
                        {isDone ? <CheckCircle2 className="h-4 w-4" /> : index + 1}
                      </div>
                      <div>
                        <p className="font-medium">{step.title}</p>
                        <p className="text-xs text-slate-400">{step.description}</p>
                      </div>
                    </li>
                  );
                })}
              </ol>
            </div>

            <div className="mt-6 flex items-center gap-2 rounded-xl border border-white/10 bg-white/5 px-4 py-3 text-xs text-slate-300">
              <MapPin className="h-4 w-4 shrink-0 text-emerald-300" aria-hidden="true" />
              Urban sites are verified with the same photo and GPS standards as farmland plantings.
            </div>
          </section>

          <Card className="border-border/70 bg-white/90 shadow-none dark:bg-slate-900/70">
            <CardHeader>
              <div className="flex items-center justify-between gap-2">
                <div>
                  <CardTitle>{activeStep.title}</CardTitle>
                  <CardDescription>{activeStep.description}</CardDescription>
                </div>
                <div className="rounded-full bg-stellar-blue/10 px-3 py-1 text-sm font-semibold text-stellar-blue">
                  Step {stepIndex + 1} of {steps.length}
                </div>
              </div>
            </CardHeader>
            <CardContent>
              <form className="space-y-5" onSubmit={handleSubmit} noValidate>
                {stepIndex === 0 ? renderStewardStep() : null}
                {stepIndex === 1 ? renderContactStep() : null}
                {stepIndex === 2 ? renderSiteStep() : null}
                {stepIndex === 3 ? renderReviewStep() : null}

                <div
                  className="rounded-2xl border border-border/70 bg-muted/40 px-4 py-3 text-sm text-muted-foreground"
                  aria-live="polite"
                >
                  {statusMessage ||
                    'Complete each step to keep the onboarding flow moving smoothly.'}
                </div>

                {isComplete ? (
                  <div className="rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-4 text-sm text-emerald-700 dark:text-emerald-300">
                    <p className="font-semibold">Community planter profile ready for review</p>
                    <p className="mt-1">
                      Your site has been prepared for a community verifier. We will email you when
                      the review is complete.
                    </p>
                  </div>
                ) : null}

                <div className="flex flex-col-reverse gap-3 pt-2 sm:flex-row sm:justify-between">
                  <Button
                    type="button"
                    stellar="primary-outline"
                    width="full"
                    onClick={handleBack}
                    disabled={stepIndex === 0 || isSubmitting}
                    className="sm:w-auto"
                  >
                    <ChevronLeft className="mr-2 h-4 w-4" aria-hidden="true" />
                    Back
                  </Button>

                  {stepIndex < steps.length - 1 ? (
                    <Button
                      type="button"
                      stellar="primary"
                      width="full"
                      onClick={handleNext}
                      className="sm:w-auto"
                    >
                      Continue
                      <ChevronRight className="ml-2 h-4 w-4" aria-hidden="true" />
                    </Button>
                  ) : (
                    <Button
                      type="submit"
                      stellar="success"
                      width="full"
                      disabled={isSubmitting}
                      className="sm:w-auto"
                    >
                      {isSubmitting ? (
                        <>
                          <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
                          Submitting
                        </>
                      ) : (
                        'Submit for review'
                      )}
                    </Button>
                  )}
                </div>
              </form>
            </CardContent>
          </Card>
        </div>
      </div>
    </CommunityWizardErrorBoundary>
  );
}
