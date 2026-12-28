/**
 * BeforeAfterSlider - A slider component overlaying before and after images
 * for reforestation project areas to demonstrate tangible impact.
 *
 * Acceptance Criteria:
 * - Slider component overlaying before and after images
 * - Available on project and forest zone pages
 * - Admin can upload and date-stamp comparison photos
 */
'use client';

import { useCallback, useState } from 'react';
import { Slider, SliderMarks } from 'react-aria-slider';
import { cn } from '@/lib/utils';

export interface BeforeAfterSliderProps {
  /** URL of the "before" image (earlier date/satellite baseline) */
  beforeImageUrl: string;
  /** URL of the "after" image (later date/current) */
  afterImageUrl: string;
  /** Date/stamp for the "before" image */
  beforeDate?: string;
  /** Date/stamp for the "after" image */
  afterDate?: string;
  /** Optional project ID for linking to project data */
  projectId?: string;
  /** Optional className for styling */
  className?: string;
  /** Callback when the comparison value changes (0-100 percent after) */
  onChange?: (value: number) => void;
}

/**
 * BeforeAfterSlider - A accessible before/after image comparison slider.
 * The thumb position (0-100) represents the "after" percentage.
 * Thumb at 0 = showing only the "before" image.
 * Thumb at 100 = showing only the "after" image.
 */
export function BeforeAfterSlider({
  beforeImageUrl,
  afterImageUrl,
  beforeDate,
  afterDate,
  projectId,
  className,
  onChange,
}: BeforeAfterSliderProps) {
  const [thumbPosition, setThumbPosition] = useState<number>(50);

  const handleThumbChange = useCallback(
    (value: number) => {
      setThumbPosition(value);
      onChange?.(value);
    },
    [onChange]
  );

  return (
    <div
      className={cn(
        'relative grouped-data-[state=closed]:pt-0 grouped-data-[state=open]:pt-2',
        'group',
        'before-after-slider',
        className
      )}
    >
      {/* Before image container */}
      <div
        className={cn(
          'absolute inset-0 before:image before:object-cover before:transition-all duration-500',
          'w-full h-full'
        )}
      >
        <img
          src={beforeImageUrl}
          alt={beforeDate ? `Before: ${beforeDate}` : 'Before image'}
          className="w-full h-full object-cover transition-opacity duration-300"
        />
      </div>

      {/* After image container */}
      <div
        className={cn(
          'absolute inset-0 after:image-after after:object-cover after:transition-all duration-500',
          'w-full h-full'
        )}
      >
        <img
          src={afterImageUrl}
          alt={afterDate ? `After: ${afterDate}` : 'After image'}
          className="w-full h-full object-cover transition-opacity duration-300"
        />
      </div>

      {/* Slider thumb */}
      <div
        className={cn(
          'absolute left-[calc(calc(${thumbPosition}%_-_1rem))] top-1/2 -translate-y-1/2',
          'w-6 h-6 rounded-full bg-white/90 shadow-lg transition-all duration-200',
          'aria-hidden'
        )}
        role="slider"
        aria-valuemin="0"
        aria-valuemax="100"
        aria-valuenow={thumbPosition}
        aria-label={`Comparison slider: ${thumbPosition}% after image`}
        onClick={handleThumbChange}
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === 'ArrowRight') {
            setThumbPosition(Math.min(100, thumbPosition + 10));
          }
          if (e.key === 'ArrowLeft') {
            setThumbPosition(Math.max(0, thumbPosition - 10));
          }
        }}
      >
        {/* Drag handle area */}
        <div
          className="w-full h-full rounded-full"
          onClick={handleThumbChange}
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
            }
          }}
        />
      </div>

      {/* Labels */}
      <div className="absolute -bottom-3 left-1/2 -translate-x-1/2 flex text-xs font-medium text-muted-foreground">
        <span>{beforeDate || 'Before'}</span>
        <span className="mx-2">|</span>
        <span>{afterDate || 'After'}</span>
      </div>

      {/* Percentage label under thumb */}
      <div
        className={cn(
          'absolute -top-3 left-1/2 -translate-x-1/2 text-xs font-medium text-emerald-600',
          'bg-white/80 px-2 py-1 rounded'
        )}
      >
        {thumbPosition}%
      </div>
    </div>
  );
}

/**
 * Hook for managing before/after comparison photos for a project.
 * Handles fetching and uploading comparison photos.
 */
export function useBeforeAfterComparison(projectId?: string) {
  const [photos, setPhotos] = useState<
    Array<{
      id: string;
      projectId: string;
      imageType: 'before' | 'after';
      imageUrl: string;
      dateStamp: string;
      uploadedBy: string;
      createdAt: string;
    }>
  >([]);

  const [loading, setLoading] = useState(false);

  const fetchPhotos = useCallback(async () => {
    if (!projectId) {
      setPhotos([]);
      return;
    }
    setLoading(true);
    try {
      const response = await fetch(`/api/admin/projects/${projectId}/comparison-photos`, {
        cache: 'no-store',
      });
      if (!response.ok) throw new Error('Failed to fetch comparison photos');
      const data = await response.json();
      setPhotos(data.photos ?? []);
    } catch (error) {
      console.error('Error fetching comparison photos:', error);
      setPhotos([]);
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  const uploadPhoto = useCallback(
    async (file: File, imageType: 'before' | 'after', dateStamp: string) => {
      if (!projectId) {
        throw new Error('Project ID is required to upload comparison photos');
      }

      setLoading(true);
      try {
        const formData = new FormData();
        formData.append('file', file);
        formData.append('imageType', imageType);
        formData.append('dateStamp', dateStamp);

        const response = await fetch(`/api/admin/projects/${projectId}/comparison-photos`, {
          method: 'POST',
          body: formData,
        });

        if (!response.ok) {
          const errorData = await response.json();
          throw new Error(errorData.error ?? 'Failed to upload comparison photo');
        }

        const data = await response.json();
        await fetchPhotos();
        return data;
      } catch (error) {
        console.error('Error uploading comparison photo:', error);
        throw error;
      } finally {
        setLoading(false);
      }
    },
    [projectId, fetchPhotos]
  );

  return {
    photos,
    loading,
    fetchPhotos,
    uploadPhoto,
  };
}