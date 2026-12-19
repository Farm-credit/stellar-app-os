'use client';

import { useEffect, useState, useCallback, type JSX } from 'react';
import {
  Satellite,
  Play,
  Pause,
  ChevronLeft,
  ChevronRight,
  TreePine,
  TrendingUp,
  Cloud,
  Globe,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import {
  classifyCanopyDensity,
  type SatelliteTimelapseResponse,
} from '@/lib/satellite/timelapse';

export interface SatelliteCanopyTimelapseProps {
  /** Pre-fetched timelapse data (e.g. from SSR or API). */
  initialData?: SatelliteTimelapseResponse;
  /** Project ID used to fetch timelapse data if initialData is not supplied. */
  projectId: string;
  /** Optional display name of the project. */
  projectName?: string;
  /** Optional location label for context. */
  location?: string;
  className?: string;
}

export function SatelliteCanopyTimelapse({
  initialData,
  projectId,
  projectName,
  location,
  className,
}: SatelliteCanopyTimelapseProps): JSX.Element {
  const [data, setData] = useState<SatelliteTimelapseResponse | null>(initialData ?? null);
  const [loading, setLoading] = useState<boolean>(!initialData);
  const [error, setError] = useState<string | null>(null);
  const [selectedIndex, setSelectedIndex] = useState<number>(
    initialData && initialData.snapshots.length > 0 ? initialData.snapshots.length - 1 : 0
  );
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [imgStage, setImgStage] = useState<'primary' | 'fallback' | 'offline'>('primary');

  useEffect(() => {
    if (initialData) {
      setData(initialData);
      setSelectedIndex(Math.max(0, initialData.snapshots.length - 1));
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError(null);

    fetch(`/api/satellite/timelapse?projectId=${encodeURIComponent(projectId)}`)
      .then((res) => {
        if (!res.ok) throw new Error(`Failed to load satellite imagery (${res.status})`);
        return res.json() as Promise<SatelliteTimelapseResponse>;
      })
      .then((payload) => {
        if (cancelled) return;
        setData(payload);
        setSelectedIndex(Math.max(0, payload.snapshots.length - 1));
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : 'Unable to load satellite timelapse');
        setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [initialData, projectId]);

  const snapshots = data?.snapshots ?? [];
  const snapshotCount = snapshots.length;
  const activeSnapshot = snapshots[selectedIndex] ?? null;

  // Reset image fallback stage when switching years
  useEffect(() => {
    setImgStage('primary');
  }, [selectedIndex, activeSnapshot?.imageUrl]);

  // Auto-advance timelapse when playing
  useEffect(() => {
    if (!isPlaying || snapshotCount <= 1) return;

    const timer = setInterval(() => {
      setSelectedIndex((prev) => (prev + 1) % snapshotCount);
    }, 1500);

    return () => clearInterval(timer);
  }, [isPlaying, snapshotCount]);

  const handleTogglePlay = useCallback(() => {
    setIsPlaying((prev) => !prev);
  }, []);

  const handlePrev = useCallback(() => {
    setIsPlaying(false);
    setSelectedIndex((prev) => Math.max(0, prev - 1));
  }, []);

  const handleNext = useCallback(() => {
    setIsPlaying(false);
    setSelectedIndex((prev) => Math.min(snapshotCount - 1, prev + 1));
  }, [snapshotCount]);

  const handleImageError = useCallback(() => {
    setImgStage((prev) => {
      if (prev === 'primary' && activeSnapshot && activeSnapshot.fallbackImageUrl !== activeSnapshot.imageUrl) {
        return 'fallback';
      }
      return 'offline';
    });
  }, [activeSnapshot]);

  if (loading) {
    return (
      <section
        aria-label="Satellite Canopy Timelapse"
        className={cn('rounded-xl border border-border bg-card p-6 shadow-sm', className)}
      >
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Satellite className="h-4 w-4 animate-pulse" aria-hidden="true" />
          <span>Loading open-access satellite imagery timelapse…</span>
        </div>
      </section>
    );
  }

  if (error || !data || !activeSnapshot) {
    return (
      <section
        aria-label="Satellite Canopy Timelapse"
        className={cn('rounded-xl border border-border bg-card p-6 shadow-sm', className)}
      >
        <p className="text-sm text-muted-foreground">
          {error ?? 'No satellite timelapse snapshots available for this project.'}
        </p>
      </section>
    );
  }

  const currentImageSrc =
    imgStage === 'primary' ? activeSnapshot.imageUrl : activeSnapshot.fallbackImageUrl;
  const canopyGainSign = data.summary.totalCanopyGainPercent >= 0 ? '+' : '';
  const yoySign =
    activeSnapshot.yoyChangePercent !== null && activeSnapshot.yoyChangePercent >= 0 ? '+' : '';
  const densityLabel = classifyCanopyDensity(activeSnapshot.canopyCoveragePercent);

  return (
    <section
      aria-label="Satellite Canopy Timelapse"
      className={cn('rounded-xl border border-border bg-card p-6 shadow-sm', className)}
    >
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <Satellite className="h-5 w-5 text-emerald-600" aria-hidden="true" />
            <h2 className="text-lg font-semibold tracking-tight">
              Satellite Canopy Growth Timelapse
            </h2>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            Annual Earth observation snapshots for {projectName ?? data.projectName ?? projectId}
            {location ? ` (${location})` : ''} from {data.startYear} to {data.endYear}.
          </p>
        </div>

        <div className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-medium text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300">
          <Globe className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{activeSnapshot.source}</span>
        </div>
      </div>

      {/* Main grid: Imagery viewport + Canopy coverage metrics */}
      <div className="mt-5 grid grid-cols-1 gap-6 lg:grid-cols-3">
        {/* Satellite imagery viewer */}
        <div className="lg:col-span-2">
          <div className="relative aspect-[16/10] w-full overflow-hidden rounded-lg border border-border bg-slate-950">
            {imgStage !== 'offline' ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={currentImageSrc}
                alt={`Satellite imagery of ${projectName ?? data.projectName ?? projectId} in ${activeSnapshot.year} (${activeSnapshot.canopyCoveragePercent}% canopy coverage)`}
                onError={handleImageError}
                className="h-full w-full object-cover transition-opacity duration-300"
              />
            ) : (
              <div
                className="flex h-full w-full flex-col items-center justify-center bg-gradient-to-br from-emerald-950 via-slate-900 to-emerald-900 p-6 text-center text-emerald-100"
                data-testid="satellite-offline-preview"
              >
                <TreePine className="mb-2 h-10 w-10 text-emerald-400" aria-hidden="true" />
                <p className="text-sm font-semibold">
                  {activeSnapshot.year} Satellite Snapshot ({activeSnapshot.canopyCoveragePercent}% Canopy)
                </p>
                <p className="mt-1 text-xs text-emerald-200/80">
                  Scene: {activeSnapshot.sceneId} · Acquired {activeSnapshot.acquisitionDate}
                </p>
              </div>
            )}

            {/* Overlay badges */}
            <div className="pointer-events-none absolute left-3 top-3 flex flex-wrap items-center gap-2">
              <span className="rounded-md bg-black/70 px-2.5 py-1 text-xs font-semibold text-white backdrop-blur-sm">
                {activeSnapshot.year}
              </span>
              <span className="rounded-md bg-emerald-600/90 px-2.5 py-1 text-xs font-semibold text-white backdrop-blur-sm">
                {activeSnapshot.canopyCoveragePercent}% Canopy
              </span>
            </div>

            <div className="pointer-events-none absolute bottom-3 left-3 right-3 flex flex-wrap items-center justify-between gap-2 text-[11px] text-white/90">
              <span className="rounded bg-black/65 px-2 py-0.5 backdrop-blur-sm">
                Acquired: {activeSnapshot.acquisitionDate} · Scene: {activeSnapshot.sceneId}
              </span>
              <span className="rounded bg-black/65 px-2 py-0.5 backdrop-blur-sm">
                BBOX: {data.bbox.west.toFixed(2)}, {data.bbox.south.toFixed(2)},{' '}
                {data.bbox.east.toFixed(2)}, {data.bbox.north.toFixed(2)}
              </span>
            </div>
          </div>

          {/* Timelapse slider & playback controls */}
          <div className="mt-4 rounded-lg border border-border bg-muted/30 p-4">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleTogglePlay}
                  aria-label={isPlaying ? 'Pause timelapse' : 'Play timelapse'}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-border bg-background text-foreground hover:bg-muted"
                >
                  {isPlaying ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
                </button>
                <button
                  type="button"
                  onClick={handlePrev}
                  disabled={selectedIndex === 0}
                  aria-label="Previous year"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-border bg-background text-foreground hover:bg-muted disabled:opacity-40"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={handleNext}
                  disabled={selectedIndex === snapshotCount - 1}
                  aria-label="Next year"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-border bg-background text-foreground hover:bg-muted disabled:opacity-40"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>

              <span className="text-sm font-semibold tabular-nums">
                Snapshot Year: <span data-testid="active-snapshot-year">{activeSnapshot.year}</span>
              </span>
            </div>

            <div className="mt-3">
              <label htmlFor={`timelapse-slider-${projectId}`} className="sr-only">
                Satellite timelapse year
              </label>
              <input
                id={`timelapse-slider-${projectId}`}
                type="range"
                min={0}
                max={Math.max(0, snapshotCount - 1)}
                step={1}
                value={selectedIndex}
                onChange={(e) => {
                  setIsPlaying(false);
                  setSelectedIndex(Number(e.target.value));
                }}
                aria-label="Satellite timelapse year"
                aria-valuetext={`${activeSnapshot.year}: ${activeSnapshot.canopyCoveragePercent}% canopy coverage`}
                className="h-2 w-full cursor-pointer accent-emerald-600"
              />

              {/* Year ticks */}
              <div className="mt-2 flex flex-wrap justify-between gap-1">
                {snapshots.map((snap, idx) => (
                  <button
                    key={snap.year}
                    type="button"
                    onClick={() => {
                      setIsPlaying(false);
                      setSelectedIndex(idx);
                    }}
                    className={cn(
                      'rounded px-2 py-0.5 text-xs font-medium transition-colors',
                      idx === selectedIndex
                        ? 'bg-emerald-600 text-white'
                        : 'text-muted-foreground hover:bg-muted hover:text-foreground'
                    )}
                  >
                    {snap.year}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>

        {/* Canopy coverage metrics panel */}
        <div className="flex flex-col justify-between gap-4">
          <div className="space-y-4">
            {/* Primary canopy coverage card */}
            <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 p-4 dark:border-emerald-900 dark:bg-emerald-950/30">
              <div className="flex items-center justify-between text-xs font-medium text-emerald-800 dark:text-emerald-300">
                <span className="inline-flex items-center gap-1.5">
                  <TreePine className="h-4 w-4" aria-hidden="true" />
                  Canopy Coverage ({activeSnapshot.year})
                </span>
                <span>{densityLabel}</span>
              </div>
              <p
                className="mt-2 text-3xl font-bold tabular-nums text-emerald-700 dark:text-emerald-300"
                data-testid="canopy-coverage-value"
              >
                {activeSnapshot.canopyCoveragePercent}%
              </p>
              <div
                className="mt-2 h-2 w-full overflow-hidden rounded-full bg-emerald-200 dark:bg-emerald-900"
                role="progressbar"
                aria-valuenow={activeSnapshot.canopyCoveragePercent}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-label="Canopy coverage percentage"
              >
                <div
                  className="h-full rounded-full bg-emerald-600 transition-all duration-300"
                  style={{ width: `${Math.min(100, Math.max(0, activeSnapshot.canopyCoveragePercent))}%` }}
                />
              </div>
            </div>

            {/* Growth since start & YoY */}
            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-lg border border-border bg-background p-3">
                <p className="flex items-center gap-1 text-xs text-muted-foreground">
                  <TrendingUp className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
                  Since {data.summary.baselineYear}
                </p>
                <p
                  className="mt-1 text-lg font-bold tabular-nums text-emerald-600"
                  data-testid="canopy-total-gain"
                >
                  {canopyGainSign}
                  {data.summary.totalCanopyGainPercent}%
                </p>
                <p className="text-[11px] text-muted-foreground">
                  Avg {data.summary.averageAnnualGainPercent >= 0 ? '+' : ''}
                  {data.summary.averageAnnualGainPercent}% / yr
                </p>
              </div>

              <div className="rounded-lg border border-border bg-background p-3">
                <p className="text-xs text-muted-foreground">Year-over-Year</p>
                <p className="mt-1 text-lg font-bold tabular-nums">
                  {activeSnapshot.yoyChangePercent === null
                    ? 'Baseline'
                    : `${yoySign}${activeSnapshot.yoyChangePercent}%`}
                </p>
                <p className="text-[11px] text-muted-foreground">
                  NDVI: {activeSnapshot.ndvi.toFixed(3)}
                </p>
              </div>
            </div>

            {/* Cloud cover & scene telemetry */}
            <div className="rounded-lg border border-border bg-background p-3 text-xs text-muted-foreground space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1">
                  <Cloud className="h-3.5 w-3.5" aria-hidden="true" />
                  Cloud Cover
                </span>
                <span className="font-medium text-foreground">
                  {activeSnapshot.cloudCoverPercent}%
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span>Baseline ({data.summary.baselineYear})</span>
                <span className="font-medium text-foreground">
                  {data.summary.baselineCanopyPercent}%
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span>Latest ({data.summary.latestYear})</span>
                <span className="font-medium text-foreground">
                  {data.summary.latestCanopyPercent}%
                </span>
              </div>
            </div>
          </div>

          <p className="text-[11px] leading-relaxed text-muted-foreground">
            Open-access Earth observation data sourced via {data.dataSources.join(' & ')}. Canopy
            coverage is derived from Fractional Vegetation Cover (FVC) over annual growing-season
            composites.
          </p>
        </div>
      </div>
    </section>
  );
}
