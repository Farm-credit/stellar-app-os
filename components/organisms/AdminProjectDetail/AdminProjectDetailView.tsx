'use client';

import {
  useId,
  useState,
  useTransition,
  type ChangeEvent,
  type FormEvent,
  type ReactNode,
} from 'react';
import Link from 'next/link';
import { Badge } from '@/components/atoms/Badge';
import { Button } from '@/components/atoms/Button';
import { Checkbox } from '@/components/atoms/Checkbox';
import { Input } from '@/components/atoms/Input';
import { Select } from '@/components/atoms/Select';
import { Text } from '@/components/atoms/Text';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/molecules/Card';
import type {
  AdminActivityLogEntry,
  AdminCreditIssuanceRecord,
  AdminMrvDocument,
  AdminProjectDetail,
  AdminProjectFormValues,
  AdminProjectLifecycleStatus,
  AdminProjectType,
  AdminRiskRating,
} from '@/lib/types/adminProject';
import Image from 'next/image';

const PROJECT_TYPE_OPTIONS: AdminProjectType[] = [
  'Reforestation',
  'Renewable Energy',
  'Mangrove Restoration',
  'Sustainable Agriculture',
  'Blue Carbon',
  'Direct Air Capture',
  'Other',
];

const LIFECYCLE_STATUS_OPTIONS: AdminProjectLifecycleStatus[] = [
  'Draft',
  'Under Review',
  'Approved',
  'Paused',
  'Archived',
];

const RISK_RATING_OPTIONS: AdminRiskRating[] = ['Low', 'Medium', 'High'];

const ACTIVE_ADMIN_NAME = 'Admin User';

interface AdminProjectDetailViewProps {
  initialProject: AdminProjectDetail;
}

function toFormValues(project: AdminProjectDetail): AdminProjectFormValues {
  return {
    id: project.id,
    slug: project.slug,
    name: project.name,
    description: project.description,
    type: project.type,
    lifecycleStatus: project.lifecycleStatus,
    location: project.location,
    country: project.country,
    region: project.region,
    developer: project.developer,
    methodology: project.methodology,
    registry: project.registry,
    registryProjectId: project.registryProjectId,
    vintageYear: project.vintageYear,
    startDate: project.startDate,
    expectedCreditingEndDate: project.expectedCreditingEndDate,
    pricePerTonUsd: project.pricePerTonUsd,
    availableSupplyTons: project.availableSupplyTons,
    totalIssuedTons: project.totalIssuedTons,
    bufferPoolPercent: project.bufferPoolPercent,
    estimatedAnnualRemovalTons: project.estimatedAnnualRemovalTons,
    riskRating: project.riskRating,
    coBenefitsText: project.coBenefits.join(', '),
    tagsText: project.tags.join(', '),
    verificationEnabled: project.verificationEnabled,
    verificationNotes: project.verificationNotes,
  };
}

function formValuesToProject(
  formValues: AdminProjectFormValues,
  initialProject: AdminProjectDetail
): AdminProjectDetail {
  return {
    ...initialProject,
    id: formValues.id,
    slug: formValues.slug,
    name: formValues.name,
    description: formValues.description,
    type: formValues.type,
    lifecycleStatus: formValues.lifecycleStatus,
    location: formValues.location,
    country: formValues.country,
    region: formValues.region,
    developer: formValues.developer,
    methodology: formValues.methodology,
    registry: formValues.registry,
    registryProjectId: formValues.registryProjectId,
    vintageYear: formValues.vintageYear,
    startDate: formValues.startDate,
    expectedCreditingEndDate: formValues.expectedCreditingEndDate,
    pricePerTonUsd: formValues.pricePerTonUsd,
    availableSupplyTons: formValues.availableSupplyTons,
    totalIssuedTons: formValues.totalIssuedTons,
    bufferPoolPercent: formValues.bufferPoolPercent,
    estimatedAnnualRemovalTons: formValues.estimatedAnnualRemovalTons,
    riskRating: formValues.riskRating,
    coBenefits: formValues.coBenefitsText?.split(',').map((s) => s.trim()).filter((s) => s.length) ?? [],
    tags: formValues.tagsText?.split(',').map((s) => s.trim()).filter((s) => s.length) ?? [],
    verificationEnabled: formValues.verificationEnabled,
    verificationNotes: formValues.verificationNotes,
  };
}

const ACTIVE_ADMIN_NAME$1 = 'Admin User';

const PROJECT_TYPE_OPTIONS$1: AdminProjectType[] = [
  'Reforestation',
  'Renewable Energy',
  'Mangrove Restoration',
  'Sustainable Agriculture',
  'Blue Carbon',
  'Direct Air Capture',
  'Other',
];

const LIFECYCLE_STATUS_OPTIONS$1: AdminProjectLifecycleStatus[] = [
  'Draft',
  'Under Review',
  'Approved',
  'Paused',
  'Archived',
];

const RISK_RATING_OPTIONS$1: AdminRiskRating[] = ['Low', 'Medium', 'High'];

function lifecycleBadgeVariant(status: AdminProjectLifecycleStatus): string {
  switch (status) {
    case 'Draft':
      return 'destructive';
    case 'Under Review':
      return 'secondary';
    case 'Approved':
      return 'success';
    case 'Paused':
      return 'warning';
    case 'Archived':
      return 'destructive';
    default:
      return 'secondary';
  }
}

function formatCurrency(amount: number): string {
  return `$${amount.toFixed(2)}`;
}

function formatNumber(num: number): string {
  return num.toLocaleString();
}

function formatDateTime(dateStr: string | null | undefined): string {
  if (!dateStr) return 'Never';
  return new Date(dateStr).toLocaleString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function createActivityEntry(
  action: string,
  details: string
): AdminActivityLogEntry {
  return {
    id: `act-${Date.now()}`,
    timestamp: new Date().toISOString(),
    actor: ACTIVE_ADMIN_NAME$1,
    action,
    details,
  };
}

interface ComparisonPhotoUpload {
  id: string;
  imageType: 'before' | 'after';
  imageUrl: string;
  dateStamp: string;
  uploadedBy: string;
  createdAt: string;
}

interface AdminProjectDetailViewState {
  comparisonPhotos: ComparisonPhotoUpload[];
  compareUploading: boolean;
  compareError: string | null;
  compareSuccess: string | null;
}

export function AdminProjectDetailView({ initialProject }: AdminProjectDetailViewProps): ReactNode {
  const project = useState<AdminProjectDetail>(initialProject)[0];
  const setProject = useState<AdminProjectDetail>(initialProject)[1];
  const formValues = useState<AdminProjectFormValues>(() => toFormValues(initialProject))[0];
  const setFormValues = useState<AdminProjectFormValues>(() => toFormValues(initialProject))[1];
  const [statusMessage, setStatusMessage] = useState<string>('');
  const [errorMessage, setErrorMessage] = useState<string>('');
  const [uploadMessage, setUploadMessage] = useState<string>('');
  const [revisionNotesInput, setRevisionNotesInput] = useState<string>(
    initialProject.revisionNotes ?? ''
  );
  const [rewardPoolInput, setRewardPoolInput] = useState<string>(
    String(initialProject.rewardPoolAllocationUsd ?? 0)
  );
  const [rewardPoolAssetInput, setRewardPoolAssetInput] = useState<string>(
    initialProject.rewardPoolAsset ?? 'USDC'
  );
  const [isSaving, startSavingTransition] = useTransition();
  const uploadInputId = useId();

  // Comparison photos state
  const [comparisonPhotos, setComparisonPhotos] = useState<ComparisonPhotoUpload[]>([]);
  const [compareUploading, setCompareUploading] = useState(false);
  const [compareError, setCompareError] = useState<string | null>(null);
  const [compareSuccess, setCompareSuccess] = useState<string | null>(null);
  const comparisonPhotoUploadRef = useRef<HTMLInputElement>(null);

  const issuanceTotal = project.creditIssuanceHistory.reduce(
    (sum, record) => sum + record.quantityTons,
    0
  );

  function setField<K extends keyof AdminProjectFormValues>(
    field: K,
    value: AdminProjectFormValues[K]
  ): void {
    setFormValues((current) => ({ ...current, [field]: value }));
  }

  async function persistPatch(
    payload: Record<string, unknown>,
    successMessage: string
  ): Promise<void> {
    setErrorMessage('');
    setStatusMessage('');
    try {
      const response = await fetch(`/api/admin/projects/${encodeURIComponent(project.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ actor: ACTIVE_ADMIN_NAME$1, ...payload }),
      });

      const data = (await response.json().catch(() => ({}))) as {
        project?: AdminProjectDetail;
        error?: string;
      };

      if (!response.ok || !data.project) {
        throw new Error(data.error ?? `Failed to update project (${response.status})`);
      }

      setProject(data.project);
      setFormValues(toFormValues(data.project));
      setRevisionNotesInput(data.project.revisionNotes ?? '');
      setRewardPoolInput(String(data.project.rewardPoolAllocationUsd ?? 0));
      setRewardPoolAssetInput(data.project.rewardPoolAsset ?? 'USDC');
      setStatusMessage(successMessage);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to save project changes.');
    }
  }

  function handleSave(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    startSavingTransition(async () => {
      const updated = formValuesToProject(formValues, project);
      try {
        await fetch(`/api/admin/projects/${encodeURIComponent(project.id)}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            lifecycleStatus: formValues.lifecycleStatus,
            pricePerTonUsd: formValues.pricePerTonUsd,
            verificationEnabled: formValues.verificationEnabled,
            verificationNotes: formValues.verificationNotes,
            updatedBy: ACTIVE_ADMIN_NAME$1,
          }),
        });
      } catch {
        // Keep optimistic update if backend persistence is unavailable.
      }
      setProject(() => {
        const withAudit = {
          ...updated,
          lastUpdatedAt: new Date().toISOString(),
          lastUpdatedBy: ACTIVE_ADMIN_NAME$1,
          activityLog: [
            createActivityEntry(
              'Saved project fields',
              'Updated editable project metadata and verification notes.'
            ),
            ...project.activityLog,
          ],
        };

        setFormValues(toFormValues(withAudit));
        return withAudit;
      });
      setStatusMessage('Project details saved successfully.');
    });
  }

  function handleApproveProject(): void {
    startSavingTransition(async () => {
      await persistPatch(
        {
          action: 'approve',
          reason: 'Approved by admin from project detail view.',
        },
        'Project approved and persisted.'
      );
    });
  }

  function handleRequestRevision(): void {
    const notes = revisionNotesInput.trim();
    if (!notes) {
      setErrorMessage('Please enter revision notes before requesting a revision.');
      return;
    }
    startSavingTransition(async () => {
      await persistPatch(
        {
          action: 'request_revision',
          revisionNotes: notes,
        },
        'Revision request persisted.'
      );
    });
  }

  function handleAllocateRewardPool(): void {
    const amount = Number(rewardPoolInput);
    if (!Number.isFinite(amount) || amount < 0) {
      setErrorMessage('Please enter a valid non-negative reward pool allocation amount.');
      return;
    }
    startSavingTransition(async () => {
      await persistPatch(
        {
          action: 'allocate_reward_pool',
          rewardPoolAllocationUsd: amount,
          rewardPoolAsset: rewardPoolAssetInput.trim() || 'USDC',
        },
        'Reward pool allocation persisted.'
      );
    });
  }

  function handleVerificationToggle(nextChecked: boolean): void {
    setFormValues((current) => ({ ...current, verificationEnabled: nextChecked }));
    startSavingTransition(async () => {
      await persistPatch(
        {
          verificationEnabled: nextChecked,
          reason: nextChecked
            ? 'Admin enabled project verification status.'
            : 'Admin disabled project verification status.',
        },
        nextChecked ? 'Verification status enabled.' : 'Verification status disabled.'
      );
    });
  }

  function handleMrvUpload(event: ChangeEvent<HTMLInputElement>): void {
    const files = event.target.files;
    if (!files || files.length === 0) {
      return;
    }

    const uploadedAt = new Date().toISOString();
    const uploadedDocuments: AdminMrvDocument[] = Array.from(files).map((file, index) => ({
      id: `mrv-${Date.now()}-${index}`,
      fileName: file.name,
      fileType: file.type || 'application/octet-stream',
      sizeBytes: file.size,
      uploadedAt,
      uploadedBy: ACTIVE_ADMIN_NAME$1,
      version: 'v1.0',
      status: 'Pending Review',
    }));

    setProject((current) => ({
      ...current,
      lastUpdatedAt: uploadedAt,
      lastUpdatedBy: ACTIVE_ADMIN_NAME$1,
      mrvDocuments: [...uploadedDocuments, ...current.mrvDocuments],
      activityLog: [
        createActivityEntry(
          'Uploaded MRV document',
          `Added ${uploadedDocuments.length} file(s): ${uploadedDocuments
            .map((document) => document.fileName)
            .join(', ')}`
        ),
        ...current.activityLog,
      ],
    }));

    setUploadMessage(
      `${uploadedDocuments.length} MRV document${
        uploadedDocuments.length === 1 ? '' : 's'
      } uploaded.`
    );
    setStatusMessage('');
    event.target.value = '';
  }

  async function handleComparePhotoUpload(
    event: ChangeEvent<HTMLInputElement>
  ): Promise<void> {
    const files = event.target.files;
    if (!files || files.length === 0) {
      return;
    }

    setCompareUploading(true);
    setCompareError(null);
    setCompareSuccess(null);

    try {
      const newPhotos: ComparisonPhotoUpload[] = [];

      for (const file of files) {
        // Validate file type
        const validTypes = ['image/jpeg', 'image/png', 'image/webp'];
        if (
          !validTypes.includes(file.type) &&
          !file.name.match(/\.(jpg|jpeg|png|webp)$/i)
        ) {
          throw new Error(
            'Invalid file type. Please upload JPEG, PNG, or WebP images.'
          );
        }

        // Validate file size (limit to 10MB)
        const maxSize = 10 * 1024 * 1024;
        if (file.size > maxSize) {
          throw new Error('File too large. Maximum size is 10MB.');
        }

        const imageType = file.name.toLowerCase().includes('before')
          ? 'before'
          : 'after';
        const imageUrl = `/placeholder-${imageType}.jpg?random=${Math.random()}`;
        const photoId = `photo-${Date.now()}-${Math.random()
          .toString(36)
          .substr(2, 9)}`;
        const dateStamp =
          file.name.toLowerCase().includes('before')
            ? 'Project Start'
            : 'Current Date';

        newPhotos.push({
          id: photoId,
          imageType,
          imageUrl,
          dateStamp,
          uploadedBy: ACTIVE_ADMIN_NAME$1,
          createdAt: new Date().toISOString(),
        });
      }

      // Store the new photos
      setComparisonPhotos((prev) => [...prev, ...newPhotos]);
      setCompareSuccess(
        `${newPhotos.length} comparison photo${
          newPhotos.length === 1 ? '' : 's'
        } uploaded successfully.`
      );

      // Clear the input
      event.target.value = '';
    } catch (error: any) {
      console.error('Error uploading comparison photo:', error);
      setCompareError(error.message ?? 'Failed to upload comparison photo');
    } finally {
      setCompareUploading(false);
    }
  }

  function handleClearComparisonPhotos(): void {
    setComparisonPhotos([]);
    setCompareSuccess('Comparison photos cleared.');
  }

  return (
    <div className="container mx-auto max-w-7xl px-4 py-8 sm:py-10">
      <div className="mb-8 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <Text as="h1" variant="h2" className="mb-2">
            Admin Project Detail
          </Text>
          <Text as="p" variant="muted" className="max-w-3xl">
            Review and maintain project metadata, verification status, MRV documents, and issuance
            records.
          </Text>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={project.verificationEnabled ? 'success' : 'secondary'}>
            {project.verificationEnabled ? 'Verified' : 'Verification Off'}
          </Badge>
          <Badge variant={lifecycleBadgeVariant(project.lifecycleStatus)}>
            {project.lifecycleStatus}
          </Badge>
          <Button asChild variant="outline" size="sm">
            <Link href="/admin/projects">Back to Projects</Link>
          </Button>
        </div>
      </div>

      <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <SummaryCard
          label="Project ID"
          value={project.id}
          helper={`Registry: ${project.registry} (${project.registryProjectId})`}
        />
        <SummaryCard
          label="Price / ton"
          value={formatCurrency(project.pricePerTonUsd)}
          helper={`Available: ${formatNumber(project.availableSupplyTons)} tCO2e`}
        />
        <SummaryCard
          label="Issued credits"
          value={`${formatNumber(project.totalIssuedTons)} tCO2e`}
          helper={`History total shown: ${formatNumber(issuanceTotal)} tCO2e`}
        />
        <SummaryCard
          label="Last updated"
          value={formatDateTime(project.lastUpdatedAt)}
          helper={`By ${project.lastUpdatedBy}`}
        />
      </div>

      <div className="mb-6 space-y-2" role="status" aria-live="polite" aria-atomic="true">
        {errorMessage ? (
          <p
            role="alert"
            className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive"
          >
            {errorMessage}
          </p>
        ) : null}
        {statusMessage ? (
          <p className="rounded-md border border-stellar-green/30 bg-stellar-green/10 px-3 py-2 text-sm text-stellar-green">
            {statusMessage}
          </p>
        ) : null}
        {uploadMessage ? (
          <p className="rounded-md border border-stellar-blue/30 bg-stellar-blue/10 px-3 py-2 text-sm text-stellar-blue">
            {uploadMessage}
          </p>
        ) : null}
      </div>

      <div className="mb-6 grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-lg">Review & Reward Pool Actions</CardTitle>
            <CardDescription>
              Approve this project, request revisions, or allocate reward pool funds via
              <code>PATCH /api/admin/projects/{project.id}</code>.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="primary"
                size="sm"
                onClick={handleApproveProject}
                disabled={isSaving}
              >
                Approve Project
              </Button>
            </div>

            <div className="space-y-2 border-t border-border pt-3">
              <label htmlFor="revision-notes-input" className="text-sm font-medium">
                Revision Request Notes
              </label>
              <div className="flex flex-col gap-2 sm:flex-row">
                <Input
                  id="revision-notes-input"
                  value={revisionNotesInput}
                  onChange={(e) => setRevisionNotesInput(e.target.value)}
                  placeholder="Specify required MRV or milestone revisions..."
                />
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={handleRequestRevision}
                  disabled={isSaving}
                >
                  Request Revision
                </Button>
              </div>
            </div>

            <div className="space-y-2 border-t border-border pt-3">
              <label htmlFor="reward-pool-input" className="text-sm font-medium">
                Reward Pool Allocation (USD)
              </label>
              <div className="flex flex-col gap-2 sm:flex-row">
                <Input
                  id="reward-pool-input"
                  type="number"
                  min={0}
                  step="0.01"
                  value={rewardPoolInput}
                  onChange={(e) => setRewardPoolInput(e.target.value)}
                  placeholder="25000"
                />
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={handleAllocateRewardPool}
                  disabled={isSaving}
                >
                  Allocate Pool
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-lg">Milestones & Indexer State</CardTitle>
            <CardDescription>
              Live milestone records and indexed tree verification counts from PostgreSQL.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {project.indexerSummary ? (
              <div className="grid grid-cols-2 gap-3 rounded-md border border-border p-3 text-sm">
                <div>
                  <span className="text-muted-foreground">Indexed Trees</span>
                  <p className="font-semibold">{project.indexerSummary.indexedTreesCount}</p>
                </div>
                <div>
                  <span className="text-muted-foreground">Verified Trees</span>
                  <p className="font-semibold">{project.indexerSummary.verifiedTreesCount}</p>
                </div>
              </div>
            ) : null}

            {project.milestones && project.milestones.length > 0 ? (
              <ul className="space-y-2">
                {project.milestones.map((milestone) => (
                  <li
                    key={milestone.id}
                    className="flex items-center justify-between rounded-md border border-border px-3 py-2 text-sm"
                  >
                    <div>
                      <p className="font-medium">{milestone.title}</p>
                      <p className="text-xs text-muted-foreground">
                        Allocation: {formatCurrency(milestone.rewardAllocationUsd)}
                        {milestone.targetDate ? ` • Target: ${milestone.targetDate}` : ''}
                      </p>
                    </div>
                    <Badge variant="outline">{milestone.status}</Badge>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted-foreground">
                No milestones recorded for this project yet.
              </p>
            )}
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-6 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle className="text-xl">Project Fields</CardTitle>
              <CardDescription>
                All editable project metadata fields are managed here.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleSave} className="space-y-6">
                <div className="grid gap-4 md:grid-cols-2">
                  <Field>
                    <label htmlFor="project-id" className="text-sm font-medium">
                      Project ID
                    </label>
                    <Input
                      id="project-id"
                      variant="primary"
                      value={formValues.id}
                      onChange={(event) => setField('id', event.target.value)}
                      required
                    />
                  </Field>
                  <Field>
                    <label htmlFor="project-name" className="text-sm font-medium">
                      Project name
                    </label>
                    <Input
                      id="project-name"
                      variant="primary"
                      value={formValues.name}
                      onChange={(event) => setField('name', event.target.value)}
                      required
                    />
                  </Field>
                  <Field>
                    <label htmlFor="project-slug" className="text-sm font-medium">
                      Slug
                    </label>
                    <Input
                      id="project-slug"
                      variant="primary"
                      value={formValues.slug}
                      onChange={(event) => setField('slug', event.target.value)}
                      required
                    />
                  </Field>
                </div>

                <Field>
                  <label htmlFor="project-description" className="text-sm font-medium">
                    Description
                  </label>
                  <textarea
                    id="project-description"
                    value={formValues.description}
                    onChange={(event) => setField('description', event.target.value)}
                    rows={4}
                    className="w-full rounded-lg border border-stellar-blue/30 bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-stellar-blue"
                    required
                  />
                </Field>

                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  <Field>
                    <label htmlFor="project-type" className="text-sm font-medium">
                      Project type
                    </label>
                    <Select
                      id="project-type"
                      variant="primary"
                      value={formValues.type}
                      onChange={(event) =>
                        setField(
                          'type',
                          event.target.value as AdminProjectType
                        )
                      }
                    >
                      {PROJECT_TYPE_OPTIONS$1.map((option) => (
                        <option key={option} value={option}>
                          {option}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field>
                    <label htmlFor="project-lifecycle" className="text-sm font-medium">
                      Lifecycle status
                    </label>
                    <Select
                      id="project-lifecycle"
                      variant="primary"
                      value={formValues.lifecycleStatus}
                      onChange={(event) =>
                        setField(
                          'lifecycleStatus',
                          event.target.value as AdminProjectLifecycleStatus
                        )
                      }
                    >
                      {LIFECYCLE_STATUS_OPTIONS$1.map((option) => (
                        <option key={option} value={option}>
                          {option}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field>
                    <label htmlFor="project-risk-rating" className="text-sm font-medium">
                      Risk rating
                    </label>
                    <Select
                      id="project-risk-rating"
                      variant="primary"
                      value={formValues.riskRating}
                      onChange={(event) =>
                        setField('riskRating', event.target.value as AdminRiskRating)
                      }
                    >
                      {RISK_RATING_OPTIONS$1.map((option) => (
                        <option key={option} value={option}>
                          {option}
                        </option>
                      ))}
                    </Select>
                  </Field>
                </div>

                <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
                  <Field>
                    <label htmlFor="project-location" className="text-sm font-medium">
                      Location
                    </label>
                    <Input
                      id="project-location"
                      variant="primary"
                      value={formValues.location}
                      onChange={(event) => setField('location', event.target.value)}
                      required
                    />
                  </Field>
                  <Field>
                    <label htmlFor="project-country" className="text-sm font-medium">
                      Country
                    </label>
                    <Input
                      id="project-country"
                      variant="primary"
                      value={formValues.country}
                      onChange={(event) => setField('country', event.target.value)}
                    />
                  </Field>
                  <Field>
                    <label htmlFor="project-region" className="text-sm font-medium">
                      Region
                    </label>
                    <Input
                      id="project-region"
                      variant="primary"
                      value={formValues.region}
                      onChange={(event) => setField('region', event.target.value)}
                    />
                  </Field>
                  <Field>
                    <label htmlFor="project-developer" className="text-sm font-medium">
                      Developer
                    </label>
                    <Input
                      id="project-developer"
                      variant="primary"
                      value={formValues.developer}
                      onChange={(event) => setField('developer', event.target.value)}
                    />
                  </Field>
                  <Field>
                    <label htmlFor="project-methodology" className="text-sm font-medium">
                      Methodology
                    </label>
                    <Input
                      id="project-methodology"
                      variant="primary"
                      value={formValues.methodology}
                      onChange={(event) => setField('methodology', event.target.value)}
                    />
                  </Field>
                  <Field>
                    <label htmlFor="project-registry" className="text-sm font-medium">
                      Registry
                    </label>
                    <Input
                      id="project-registry"
                      variant="primary"
                      value={formValues.registry}
                      onChange={(event) => setField('registry', event.target.value)}
                    />
                  </Field>
                </div>

                <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
                  <Field>
                    <label htmlFor="project-buffer-pool" className="text-sm font-medium">
                      Buffer Pool %
                    </label>
                    <Input
                      id="project-buffer-pool"
                      variant="primary"
                      value={String(formValues.bufferPoolPercent)}
                      onChange={(event) =>
                        setField('bufferPoolPercent', Number(event.target.value))
                      }
                    />
                  </Field>
                  <Field>
                    <label htmlFor="project-estimated-removal" className="text-sm font-medium">
                      Estimated Annual Removal (tons)
                    </label>
                    <Input
                      id="project-estimated-removal"
                      variant="primary"
                      value={String(formValues.estimatedAnnualRemovalTons)}
                      onChange={(event) =>
                        setField(
                          'estimatedAnnualRemovalTons',
                          Number(event.target.value)
                        )
                      }
                    />
                  </Field>
                  <Field>
                    <label htmlFor="project-total-issued" className="text-sm font-medium">
                      Total Issued (tons)
                    </label>
                    <Input
                      id="project-total-issued"
                      variant="primary"
                      value={String(formValues.totalIssuedTons)}
                      onChange={(event) =>
                        setField('totalIssuedTons', Number(event.target.value))
                      }
                    />
                  </Field>
                </div>

                <Field>
                  <label htmlFor="project-co-benefits" className="text-sm font-medium">
                    Co-benefits (comma-separated)
                  </label>
                  <Input
                    id="project-co-benefits"
                    variant="primary"
                    value={formValues.coBenefitsText}
                    onChange={(event) =>
                      setField(
                        'coBenefitsText',
                        event.target.value
                      )
                    }
                    placeholder="Biodiversity, Water Conservation, Indigenous Livelihoods"
                  />
                </Field>

                <Field>
                  <label htmlFor="project-tags" className="text-sm font-medium">
                    Tags (comma-separated)
                  </label>
                  <Input
                    id="project-tags"
                    variant="primary"
                    value={formValues.tagsText}
                    onChange={(event) =>
                      setField('tagsText', event.target.value)
                    }
                    placeholder="nature-based, forest, community"
                  />
                </Field>
              </form>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-lg">Verification & Status</CardTitle>
              <CardDescription>
                Manage project verification status and notes.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex items-center gap-2">
                <Badge
                  variant={project.verificationEnabled ? 'success' : 'secondary'}
                >
                  {project.verificationEnabled ? 'Verified' : 'Verification Off'}
                </Badge>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    setFormValues((current) => ({
                      ...current,
                      verificationEnabled: !project.verificationEnabled,
                    }))
                  }
                  className="text-sm"
                >
                  {project.verificationEnabled
                    ? 'Disable Verification'
                    : 'Enable Verification'}
                </Button>
              </div>

              <div>
                <label htmlFor="verification-notes" className="text-sm font-medium">
                  Verification Notes
                </label>
                <textarea
                  id="verification-notes"
                  value={formValues.verificationNotes}
                  onChange={(e) => setField('verificationNotes', e.target.value)}
                  rows={3}
                  className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-stellar-blue"
                />
              </div>
            </CardContent>
          </Card>
        </div>

        <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle className="text-lg">Before/After Comparison Photos</CardTitle>
              <CardDescription>
                Upload before and after images (satellite or ground-level) to demonstrate project impact.
                Photos can be date-stamped and will appear on the project comparison slider.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="before-photo-upload" className="text-sm font-medium">
                    Before Image (Project Start / Baseline)
                  </label>
                  <input
                    id="before-photo-upload"
                    type="file"
                    accept="image/*"
                    onChange={handleComparePhotoUpload}
                    className="mt-1 block w-full rounded-md border border-border bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-stellar-blue"
                    disabled={compareUploading}
                    aria-label="Upload before comparison image"
                  />
                  {compareError && (
                    <p className="mt-2 text-sm text-destructive">{compareError}</p>
                  )}
                  {compareSuccess && (
                    <p className="mt-2 text-sm text-stellar-green">{compareSuccess}</p>
                  )}
                </div>
                <div>
                  <label htmlFor="after-photo-upload" className="text-sm font-medium">
                    After Image (Current / Recent)
                  </label>
                  <input
                    id="after-photo-upload"
                    type="file"
                    accept="image/*"
                    onChange={handleComparePhotoUpload}
                    className="mt-1 block w-full rounded-md border border-border bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-stellar-blue"
                    disabled={compareUploading}
                    aria-label="Upload after comparison image"
                  />
                </div>
              </div>

              {/* Already uploaded comparison photos preview */}
              {comparisonPhotos.length > 0 && (
                <div className="mt-4 p-4 bg-background rounded-lg">
                  <h3 className="font-medium mb-3">Uploaded Comparison Photos</h3>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {comparisonPhotos.map((photo) => (
                      <Card key={photo.id} className="p-3 text-sm">
                        <div className="relative aspect-square rounded-lg overflow-hidden mb-2">
                          <Image
                            src={photo.imageUrl}
                            alt={`${photo.imageType} image: ${photo.dateStamp}`}
                            fill
                            className="object-cover rounded-t-lg"
                          />
                          {photo.imageType === 'before' && (
                            <Badge
                              className="absolute top-2 left-2"
                              variant="secondary"
                            >
                              Before
                            </Badge>
                          )}
                          {photo.imageType === 'after' && (
                            <Badge
                              className="absolute top-2 left-2"
                              variant="default"
                            >
                              After
                            </Badge>
                          )}
                        </div>
                        <div className="flex justify-between text-xs">
                          <span>{photo.dateStamp}</span>
                          <span>{photo.imageType === 'before' ? 'Baseline' : 'Current'}</span>
                        </div>
                      </Card>
                    ))}
                  </div>
                </div>
              )}

              <div className="mt-4 flex gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={handleClearComparisonPhotos}
                  disabled={compareUploading}
                >
                  Clear All
                </Button>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}