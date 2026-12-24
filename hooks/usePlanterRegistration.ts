'use client';

import { useState, useCallback } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { planterRegistrationSchema } from '@/lib/schemas/planter-registration';
import type { PlanterRegistrationFormData } from '@/lib/schemas/planter-registration';
import { REGISTRATION_STEPS, type RegistrationStep } from '@/lib/types/planter';
import type { RegisterPlanterResponse } from '@/lib/types/planter';
import { useOfflinePhotoQueue } from '@/hooks/useOfflinePhotoQueue';
import { useAnnouncer } from '@/components/ui/live-region';
import {
  CLIENT_DEFAULT_DUPLICATE_THRESHOLD,
  recordLocalPhotoHash,
  warnDuplicatePhotoDetected,
} from '@/lib/image/client-phash';
import type { PHashHex } from '@/lib/image/dct-core';

const ALLOWED_PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const MAX_PHOTO_SIZE_BYTES = 5 * 1024 * 1024; // 5 MB

export interface UsePlanterRegistrationReturn {
  form: ReturnType<typeof useForm<PlanterRegistrationFormData>>;
  currentStep: RegistrationStep;
  currentStepIndex: number;
  totalSteps: number;
  goNext: () => Promise<void>;
  goBack: () => void;
  photoPreviewUrl: string | null;
  isUploadingPhoto: boolean;
  photoUploadError: string | null;
  uploadPhoto: (file: File) => Promise<void>;
  clearPhoto: () => void;
  isSubmitting: boolean;
  submitError: string | null;
  planterId: string | null;
  submitRegistration: () => Promise<void>;
  isOnline: boolean;
  pendingUploads: number;
  manualSync: () => void;
}

/** Fields that belong to each step — used for per-step validation */
const STEP_FIELDS: Record<RegistrationStep, (keyof PlanterRegistrationFormData)[]> = {
  wallet: ['walletPublicKey'],
  profile: ['displayName', 'bio', 'profilePhotoIpfsCid'],
  regions: ['countryCode', 'regions'],
  review: ['termsAccepted'],
};

export function usePlanterRegistration(): UsePlanterRegistrationReturn {
  const [currentStepIndex, setCurrentStepIndex] = useState(0);
  const [photoPreviewUrl, setPhotoPreviewUrl] = useState<string | null>(null);
  const [isUploadingPhoto, setIsUploadingPhoto] = useState(false);
  const [photoUploadError, setPhotoUploadError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [planterId, setPlanterId] = useState<string | null>(null);

  const announceAlert = useAnnouncer('planter-photo-upload-alert', true);

  const form = useForm<PlanterRegistrationFormData>({
    resolver: zodResolver(planterRegistrationSchema),
    defaultValues: {
      walletPublicKey: '',
      displayName: '',
      bio: '',
      profilePhotoIpfsCid: '',
      countryCode: '',
      regions: [],
      termsAccepted: undefined,
    },
    mode: 'onChange',
  });

  /**
   * Upload a single profile photo to IPFS through the API and return its CID.
   * Shared by the immediate (online) path and the durable offline queue, so
   * validation, duplicate-photo warnings and hash recording stay identical.
   */
  const uploadPlanterPhoto = useCallback(
    async (file: File): Promise<{ cid: string; hash?: string }> => {
      const formData = new FormData();
      formData.append('photo', file);
      const currentWallet = form.getValues('walletPublicKey')?.trim();
      if (currentWallet) {
        formData.append('walletAddress', currentWallet);
      }

      const res = await fetch('/api/planters/upload-photo', {
        method: 'POST',
        body: formData,
      });

      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as {
          error?: string;
          code?: string;
          hash?: string;
          distance?: number;
          similarity?: number;
          threshold?: number;
          duplicateOf?: number;
        };

        if (
          res.status === 422 &&
          (data.code === 'DUPLICATE_PHOTO' ||
            (typeof data.error === 'string' && /duplicate/i.test(data.error)))
        ) {
          const distance = data.distance ?? 0;
          const threshold = data.threshold ?? CLIENT_DEFAULT_DUPLICATE_THRESHOLD;
          warnDuplicatePhotoDetected(
            {
              hash: (data.hash ?? '0000000000000000') as PHashHex,
              distance,
              threshold,
              similarityScore:
                typeof data.similarity === 'number'
                  ? data.similarity
                  : Math.max(0, Math.min(1, 1 - distance / 64)),
              source: 'upload-response',
              duplicateId: data.duplicateOf,
            },
            'planter-registration'
          );
        }

        throw new Error(data.error ?? 'Photo upload failed. Please try again.');
      }

      const { cid, hash } = (await res.json()) as { cid: string; hash?: string };
      if (hash && /^[0-9a-f]{16}$/i.test(hash)) {
        recordLocalPhotoHash({
          hash: hash.toLowerCase(),
          entityType: 'planter',
          entityId: form.getValues('walletPublicKey')?.trim() || cid,
          fileName: file.name,
          storageRef: cid,
        });
      }

      return { cid, hash };
    },
    [form]
  );

  // Photos captured offline are stored in IndexedDB and uploaded automatically
  // when the device reconnects (issue #1918).
  const { isOnline, pendingCount, syncNow, enqueuePhoto } = useOfflinePhotoQueue({
    uploader: uploadPlanterPhoto,
    onUploaded: (_item, result) => {
      form.setValue('profilePhotoIpfsCid', result.cid, { shouldValidate: true });
      announceAlert('Saved photo uploaded. Your profile photo is ready.');
    },
  });

  const manualSync = useCallback(() => {
    void syncNow();
  }, [syncNow]);

  const currentStep = REGISTRATION_STEPS[currentStepIndex];
  const totalSteps = REGISTRATION_STEPS.length;

  /** Validate fields for the current step then advance */
  const goNext = useCallback(async () => {
    const fieldsToValidate = STEP_FIELDS[currentStep];
    const isValid = await form.trigger(fieldsToValidate);
    if (!isValid) return;
    setCurrentStepIndex((i) => Math.min(i + 1, totalSteps - 1));
  }, [currentStep, form, totalSteps]);

  const goBack = useCallback(() => {
    setCurrentStepIndex((i) => Math.max(i - 1, 0));
  }, []);

  /** Client-side validation then server-side IPFS upload */
  const uploadPhoto = useCallback(
    async (file: File) => {
      setPhotoUploadError(null);

      // Client-side guard (mirrors server-side validation)
      if (!ALLOWED_PHOTO_TYPES.includes(file.type)) {
        setPhotoUploadError('Only JPEG, PNG, and WebP images are accepted.');
        return;
      }
      if (file.size > MAX_PHOTO_SIZE_BYTES) {
        setPhotoUploadError('File is too large. Maximum size is 5 MB.');
        return;
      }

      // Show local preview immediately for better UX
      const objectUrl = URL.createObjectURL(file);
      setPhotoPreviewUrl(objectUrl);
      setIsUploadingPhoto(true);

      // If offline, persist the photo in IndexedDB for automatic retry
      if (!isOnline) {
        try {
          await enqueuePhoto(file, {
            walletAddress: form.getValues('walletPublicKey')?.trim() ?? '',
          });
          setPhotoUploadError(
            'You are offline. Photo saved on this device and will upload when the connection is restored.'
          );
          setIsUploadingPhoto(false);
          return;
        } catch (_err) {
          setPhotoUploadError('Failed to save the photo for offline upload.');
          setPhotoPreviewUrl(null);
          URL.revokeObjectURL(objectUrl);
          setIsUploadingPhoto(false);
          return;
        }
      }

      // Online: upload immediately
      try {
        const { cid } = await uploadPlanterPhoto(file);
        form.setValue('profilePhotoIpfsCid', cid, { shouldValidate: true });
      } catch (err) {
        const errMessage =
          err instanceof Error ? err.message : 'Photo upload failed. Please try again.';
        announceAlert(errMessage);
        setPhotoUploadError(errMessage);
        // Reset preview on failure
        setPhotoPreviewUrl(null);
        URL.revokeObjectURL(objectUrl);
        form.setValue('profilePhotoIpfsCid', '', { shouldValidate: false });
      } finally {
        setIsUploadingPhoto(false);
      }
    },
    [announceAlert, enqueuePhoto, form, isOnline, uploadPlanterPhoto]
  );

  const clearPhoto = useCallback(() => {
    if (photoPreviewUrl) URL.revokeObjectURL(photoPreviewUrl);
    setPhotoPreviewUrl(null);
    setPhotoUploadError(null);
    form.setValue('profilePhotoIpfsCid', '', { shouldValidate: false });
  }, [photoPreviewUrl, form]);

  /** Submit the full registration payload to the API */
  const submitRegistration = useCallback(async () => {
    const isValid = await form.trigger();
    if (!isValid) return;

    setIsSubmitting(true);
    setSubmitError(null);

    try {
      const payload = form.getValues();

      const res = await fetch('/api/planters/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(data.error ?? 'Registration failed. Please try again.');
      }

      const data = (await res.json()) as RegisterPlanterResponse;
      setPlanterId(data.planterId);
    } catch (err) {
      // Display a generic error message — not internal details
      setSubmitError(err instanceof Error ? err.message : 'Registration failed. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  }, [form]);

  return {
    form,
    currentStep,
    currentStepIndex,
    totalSteps,
    goNext,
    goBack,
    photoPreviewUrl,
    isUploadingPhoto,
    photoUploadError,
    uploadPhoto,
    clearPhoto,
    isSubmitting,
    submitError,
    planterId,
    submitRegistration,
    isOnline,
    pendingUploads: pendingCount,
    manualSync,
  };
}
