'use client';

import { useCallback, useMemo, useState } from 'react';
import Link from 'next/link';
import { useListingValidation } from '@/hooks/useListingValidation';
import { useListCredit } from '@/hooks/useListCredit';
import { useWallet } from '@/hooks/useWallet';

export type CreditType =
  | 'forestry'
  | 'renewable_energy'
  | 'soil_carbon'
  | 'blue_carbon'
  | 'methane_capture'
  | 'energy_efficiency';

export type VerificationMethod =
  | 'Verra'
  | 'Gold Standard'
  | 'Climate Action Reserve'
  | 'Plan Vivo'
  | 'Pending';

export interface VerifiedProject {
  projectId: string;
  projectName: string;
  vintageYear: number;
  location: string;
}

export interface CreateListingInput {
  creditType: CreditType;
  quantityTons: number;
  pricePerTonUsd: number;
  verificationMethod: VerificationMethod;
  projectId: string;
  projectName: string;
  vintageYear: number;
  location: string;
}

export interface PublishedListing extends CreateListingInput {
  id: string;
  status: 'published' | 'pending';
  createdAt?: string;
}

export interface CreateListingFormProps {
  projects?: VerifiedProject[];
  onPublished?: (listing: PublishedListing) => void;
  onCancel?: () => void;
}

const CREDIT_TYPE_OPTIONS: { value: CreditType; label: string }[] = [
  { value: 'forestry', label: 'Forestry' },
  { value: 'renewable_energy', label: 'Renewable Energy' },
  { value: 'soil_carbon', label: 'Soil Carbon' },
  { value: 'blue_carbon', label: 'Blue Carbon' },
  { value: 'methane_capture', label: 'Methane Capture' },
  { value: 'energy_efficiency', label: 'Energy Efficiency' },
];

const VERIFICATION_METHOD_OPTIONS: VerificationMethod[] = [
  'Verra',
  'Gold Standard',
  'Climate Action Reserve',
  'Plan Vivo',
  'Pending',
];

const DEFAULT_PROJECTS: VerifiedProject[] = [];

interface FormState {
  creditType: CreditType | '';
  quantityTons: string;
  pricePerTonUsd: string;
  verificationMethod: VerificationMethod | '';
  projectId: string;
}

const INITIAL_FORM_STATE: FormState = {
  creditType: '',
  quantityTons: '',
  pricePerTonUsd: '',
  verificationMethod: '',
  projectId: '',
};

export default function CreateListingForm({
  projects = DEFAULT_PROJECTS,
  onPublished,
  onCancel,
}: CreateListingFormProps) {
  const [form, setForm] = useState<FormState>(INITIAL_FORM_STATE);
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [submitAttempted, setSubmitAttempted] = useState(false);
  const [publishedListing, setPublishedListing] = useState<PublishedListing | null>(null);

  const { isConnected } = useWallet();

  const selectedProject = useMemo(
    () => projects.find((project) => project.projectId === form.projectId) ?? null,
    [projects, form.projectId],
  );

  const validationInput = useMemo(
    () => ({
      creditType: form.creditType,
      quantityTons: form.quantityTons === '' ? undefined : Number(form.quantityTons),
      pricePerTonUsd: form.pricePerTonUsd === '' ? undefined : Number(form.pricePerTonUsd),
      verificationMethod: form.verificationMethod,
      projectId: form.projectId,
      projectName: selectedProject?.projectName,
      vintageYear: selectedProject?.vintageYear,
      location: selectedProject?.location,
    }),
    [form, selectedProject],
  );

  const { errors, validateField, validateAll, isValid } = useListingValidation(validationInput);

  const {
    mutate: listCredit,
    isPending,
    isError,
    error,
    reset: resetMutation,
  } = useListCredit();

  const updateField = useCallback(
    <K extends keyof FormState>(field: K, value: FormState[K]) => {
      setForm((prev) => ({ ...prev, [field]: value }));
      setTouched((prev) => ({ ...prev, [field]: true }));
      validateField(field, value);
      if (publishedListing) {
        setPublishedListing(null);
      }
      if (isError) {
        resetMutation();
      }
    },
    [validateField, publishedListing, isError, resetMutation],
  );

  const handleBlur = useCallback(
    (field: keyof FormState) => {
      setTouched((prev) => ({ ...prev, [field]: true }));
      validateField(field, form[field]);
    },
    [form, validateField],
  );

  const showError = useCallback(
    (field: keyof FormState): string | undefined => {
      if (!submitAttempted && !touched[field]) return undefined;
      return errors?.[field];
    },
    [errors, submitAttempted, touched],
  );

  const handleSubmit = useCallback(
    (event: React.FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      setSubmitAttempted(true);

      const allValid = validateAll();
      if (!allValid || !isValid) {
        return;
      }

      if (!selectedProject) {
        return;
      }

      const payload: CreateListingInput = {
        creditType: form.creditType as CreditType,
        quantityTons: Number(form.quantityTons),
        pricePerTonUsd: Number(form.pricePerTonUsd),
        verificationMethod: form.verificationMethod as VerificationMethod,
        projectId: selectedProject.projectId,
        projectName: selectedProject.projectName,
        vintageYear: selectedProject.vintageYear,
        location: selectedProject.location,
      };

      listCredit(payload, {
        onSuccess: (listing: PublishedListing) => {
          setPublishedListing(listing);
          onPublished?.(listing);
        },
      });
    },
    [form, selectedProject, validateAll, isValid, listCredit, onPublished],
  );

  const handleReset = useCallback(() => {
    setForm(INITIAL_FORM_STATE);
    setTouched({});
    setSubmitAttempted(false);
    setPublishedListing(null);
    resetMutation();
  }, [resetMutation]);

  const submitDisabled = !isConnected || isPending || Boolean(publishedListing);

  if (publishedListing) {
    return (
      <div className="rounded-lg border border-green-200 bg-green-50 p-6" role="status">
        <h2 className="text-lg font-semibold text-green-900">Listing published</h2>
        <p className="mt-2 text-sm text-green-800">
          Your carbon credit listing has been published successfully.
        </p>
        <dl className="mt-4 grid grid-cols-1 gap-2 text-sm text-green-900 sm:grid-cols-2">
          <div>
            <dt className="font-medium">Credit type</dt>
            <dd>{publishedListing.creditType}</dd>
          </div>
          <div>
            <dt className="font-medium">Quantity</dt>
            <dd>{publishedListing.quantityTons} tons</dd>
          </div>
          <div>
            <dt className="font-medium">Price per ton</dt>
            <dd>${publishedListing.pricePerTonUsd}</dd>
          </div>
          <div>
            <dt className="font-medium">Verification</dt>
            <dd>{publishedListing.verificationMethod}</dd>
          </div>
        </dl>
        <div className="mt-6 flex flex-wrap gap-3">
          <Link
            href={`/marketplace/listings/${publishedListing.id}`}
            className="rounded-md bg-green-700 px-4 py-2 text-sm font-medium text-white hover:bg-green-800"
          >
            View published listing
          </Link>
          <button
            type="button"
            onClick={handleReset}
            className="rounded-md border border-green-700 px-4 py-2 text-sm font-medium text-green-800 hover:bg-green-100"
          >
            Create another listing
          </button>
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} noValidate className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold text-gray-900">Create carbon credit listing</h2>
        <p className="mt-1 text-sm text-gray-600">
          List carbon credits from a verified project. All fields are required.
        </p>
      </div>

      {!isConnected && (
        <div
          className="rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800"
          role="alert"
        >
          Connect your wallet to publish a listing.
        </div>
      )}

      <div className="space-y-1">
        <label htmlFor="creditType" className="block text-sm font-medium text-gray-700">
          Credit type
        </label>
        <select
          id="creditType"
          name="creditType"
          value={form.creditType}
          onChange={(e) => updateField('creditType', e.target.value as CreditType | '')}
          onBlur={() => handleBlur('creditType')}
          aria-invalid={Boolean(showError('creditType'))}
          aria-describedby={showError('creditType') ? 'creditType-error' : undefined}
          className="w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-sm focus:border-green-600 focus:outline-none focus:ring-1 focus:ring-green-600"
        >
          <option value="">Select a credit type</option>
          {CREDIT_TYPE_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
        {showError('creditType') && (
          <p id="creditType-error" className="text-sm text-red-600">
            {showError('creditType')}
          </p>
        )}
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="space-y-1">
          <label htmlFor="quantityTons" className="block text-sm font-medium text-gray-700">
            Quantity (tons)
          </label>
          <input
            id="quantityTons"
            name="quantityTons"
            type="number"
            inputMode="decimal"
            min="0"
            step="any"
            value={form.quantityTons}
            onChange={(e) => updateField('quantityTons', e.target.value)}
            onBlur={() => handleBlur('quantityTons')}
            aria-invalid={Boolean(showError('quantityTons'))}
            aria-describedby={showError('quantityTons') ? 'quantityTons-error' : undefined}
            placeholder="e.g. 100"
            className="w-full rounded-md border border-gray-300 px-3 py-2 text-sm focus:border-green-600 focus:outline-none focus:ring-1 focus:ring-green-600"
          />
          {showError('quantityTons') && (
            <p id="quantityTons-error" className="text-sm text-red-600">
              {showError('quantityTons')}
            </p>
          )}
        </div>

        <div className="space-y-1">
          <label htmlFor="pricePerTonUsd" className="block text-sm font-medium text-gray-700">
            Price per ton (USD)
          </label>
          <input
            id="pricePerTonUsd"
            name="pricePerTonUsd"
            type="number"
            inputMode="decimal"
            min="0"
            step="any"
            value={form.pricePerTonUsd}
            onChange={(e) => updateField('pricePerTonUsd', e.target.value)}
            onBlur={() => handleBlur('pricePerTonUsd')}
            aria-invalid={Boolean(showError('pricePerTonUsd'))}
            aria-describedby={showError('pricePerTonUsd') ? 'pricePerTonUsd-error' : undefined}
            placeholder="e.g. 25.00"
            className="w-full rounded-md border border-gray-300 px-3 py-2 text-sm focus:border-green-600 focus:outline-none focus:ring-1 focus:ring-green-600"
          />
          {showError('pricePerTonUsd') && (
            <p id="pricePerTonUsd-error" className="text-sm text-red-600">
              {showError('pricePerTonUsd')}
            </p>
          )}
        </div>
      </div>

      <div className="space-y-1">
        <label htmlFor="verificationMethod" className="block text-sm font-medium text-gray-700">
          Verification method
        </label>
        <select
          id="verificationMethod"
          name="verificationMethod"
          value={form.verificationMethod}
          onChange={(e) =>
            updateField('verificationMethod', e.target.value as VerificationMethod | '')
          }
          onBlur={() => handleBlur('verificationMethod')}
          aria-invalid={Boolean(showError('verificationMethod'))}
          aria-describedby={showError('verificationMethod') ? 'verificationMethod-error' : undefined}
          className="w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-sm focus:border-green-600 focus:outline-none focus:ring-1 focus:ring-green-600"
        >
          <option value="">Select a verification method</option>
          {VERIFICATION_METHOD_OPTIONS.map((method) => (
            <option key={method} value={method}>
              {method}
            </option>
          ))}
        </select>
        {showError('verificationMethod') && (
          <p id="verificationMethod-error" className="text-sm text-red-600">
            {showError('verificationMethod')}
          </p>
        )}
      </div>

      <div className="space-y-1">
        <label htmlFor="projectId" className="block text-sm font-medium text-gray-700">
          Verified project
        </label>
        <select
          id="projectId"
          name="projectId"
          value={form.projectId}
          onChange={(e) => updateField('projectId', e.target.value)}
          onBlur={() => handleBlur('projectId')}
          aria-invalid={Boolean(showError('projectId'))}
          aria-describedby={showError('projectId') ? 'projectId-error' : undefined}
          className="w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-sm focus:border-green-600 focus:outline-none focus:ring-1 focus:ring-green-600"
        >
          <option value="">Select a verified project</option>
          {projects.map((project) => (
            <option key={project.projectId} value={project.projectId}>
              {project.projectName} ({project.vintageYear}) — {project.location}
            </option>
          ))}
        </select>
        {showError('projectId') && (
          <p id="projectId-error" className="text-sm text-red-600">
            {showError('projectId')}
          </p>
        )}
        {projects.length === 0 && (
          <p className="text-sm text-gray-500">
            No verified projects available. Add a verified project to continue.
          </p>
        )}
      </div>

      {selectedProject && (
        <div className="rounded-md border border-gray-200 bg-gray-50 p-4 text-sm text-gray-700">
          <p className="font-medium text-gray-900">{selectedProject.projectName}</p>
          <p className="mt-1">
            Vintage year: {selectedProject.vintageYear} · Location: {selectedProject.location}
          </p>
        </div>
      )}

      {isError && (
        <div
          className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700"
          role="alert"
        >
          {error instanceof Error ? error.message : 'Failed to publish listing. Please try again.'}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <button
          type="submit"
          disabled={submitDisabled}
          className="rounded-md bg-green-700 px-4 py-2 text-sm font-medium text-white hover:bg-green-800 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {isPending ? 'Publishing…' : 'Publish listing'}
        </button>
        {onCancel && (
          <button
            type="button"
            onClick={onCancel}
            disabled={isPending}
            className="rounded-md border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-50"
          >
            Cancel
          </button>
        )}
        {isPending && (
          <span className="text-sm text-gray-600" role="status">
            Submitting listing…
          </span>
        )}
      </div>
    </form>
  );
}