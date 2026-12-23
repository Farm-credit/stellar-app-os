'use client';

import { useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import Link from 'next/link';
import exifr from 'exifr';
import {
  AlertCircle,
  Camera,
  CheckCircle2,
  Compass,
  Loader2,
  MapPin,
  RefreshCw,
  Sprout,
  Upload,
  Wallet,
} from 'lucide-react';
import { useWallet } from '@/hooks/useWallet';

interface ExifSummary {
  latitude?: number;
  longitude?: number;
  capturedAt?: string;
  cameraModel?: string;
}

interface UploadResult {
  message: string;
  ipfsCid?: string;
  ipfsUrl?: string;
  gatewayUrl?: string;
  s3Key?: string;
  cdnUrl?: string;
  hash?: string;
}

const SPECIES_OPTIONS = [
  'Mangrove (Rhizophora mangle)',
  'Acacia (Acacia senegal)',
  'Shea (Vitellaria paradoxa)',
  'Moringa (Moringa oleifera)',
  'Mahogany (Khaya senegalensis)',
  'Teak (Tectona grandis)',
  'Other native species',
] as const;

const MAX_FILE_SIZE_BYTES = 15 * 1024 * 1024; // 15 MB

function isValidCoordinate(lat: string, lon: string): boolean {
  const latNum = Number(lat);
  const lonNum = Number(lon);
  if (!lat.trim() || !lon.trim() || Number.isNaN(latNum) || Number.isNaN(lonNum)) {
    return false;
  }
  return latNum >= -90 && latNum <= 90 && lonNum >= -180 && lonNum <= 180;
}

export default function StewardQuickUploadPage() {
  const { wallet, connect, isLoading: walletLoading } = useWallet();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [exifSummary, setExifSummary] = useState<ExifSummary | null>(null);
  const [isExtractingExif, setIsExtractingExif] = useState(false);

  const [latitude, setLatitude] = useState('');
  const [longitude, setLongitude] = useState('');
  const [gpsSource, setGpsSource] = useState<'exif' | 'device' | 'manual' | null>(null);
  const [isLocating, setIsLocating] = useState(false);

  const [stewardId, setStewardId] = useState('');
  const [species, setSpecies] = useState<string>(SPECIES_OPTIONS[0]);
  const [treeCount, setTreeCount] = useState('1');
  const [region, setRegion] = useState('');
  const [treeId, setTreeId] = useState('');
  const [notes, setNotes] = useState('');

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [uploadResult, setUploadResult] = useState<UploadResult | null>(null);

  useEffect(() => {
    if (wallet?.publicKey && !stewardId) {
      setStewardId(wallet.publicKey);
    }
  }, [wallet?.publicKey, stewardId]);

  useEffect(() => {
    return () => {
      if (previewUrl) {
        URL.revokeObjectURL(previewUrl);
      }
    };
  }, [previewUrl]);

  const handlePhotoChange = useCallback(
    async (event: ChangeEvent<HTMLInputElement>) => {
      const file = event.target.files?.[0];
      if (!file) return;

      setErrorMessage(null);
      setUploadResult(null);

      if (!file.type.startsWith('image/')) {
        setErrorMessage('Please select a valid image file (JPEG, PNG, or WebP).');
        return;
      }

      if (file.size > MAX_FILE_SIZE_BYTES) {
        setErrorMessage('Photo is too large. Please choose an image under 15 MB.');
        return;
      }

      if (previewUrl) {
        URL.revokeObjectURL(previewUrl);
      }

      const objectUrl = URL.createObjectURL(file);
      setPhotoFile(file);
      setPreviewUrl(objectUrl);
      setIsExtractingExif(true);
      setExifSummary(null);

      try {
        const [gpsData, parsedExif] = await Promise.all([
          exifr.gps(file).catch(() => null),
          exifr.parse(file, { tiff: true, exif: true, gps: false }).catch(() => null),
        ]);

        const summary: ExifSummary = {};

        if (
          gpsData &&
          typeof gpsData.latitude === 'number' &&
          typeof gpsData.longitude === 'number' &&
          !Number.isNaN(gpsData.latitude) &&
          !Number.isNaN(gpsData.longitude)
        ) {
          summary.latitude = gpsData.latitude;
          summary.longitude = gpsData.longitude;
          setLatitude(gpsData.latitude.toFixed(6));
          setLongitude(gpsData.longitude.toFixed(6));
          setGpsSource('exif');
        }

        if (parsedExif) {
          const rawDate = parsedExif.DateTimeOriginal ?? parsedExif.CreateDate;
          if (rawDate instanceof Date && !Number.isNaN(rawDate.getTime())) {
            summary.capturedAt = rawDate.toISOString();
          } else if (typeof rawDate === 'string') {
            summary.capturedAt = rawDate;
          }

          const make = typeof parsedExif.Make === 'string' ? parsedExif.Make.trim() : '';
          const model = typeof parsedExif.Model === 'string' ? parsedExif.Model.trim() : '';
          const combined = [make, model].filter(Boolean).join(' ');
          if (combined) {
            summary.cameraModel = combined;
          }
        }

        setExifSummary(summary);
      } catch {
        setExifSummary(null);
      } finally {
        setIsExtractingExif(false);
      }
    },
    [previewUrl]
  );

  const handleUseDeviceGps = useCallback(() => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setErrorMessage('Geolocation is not supported on this device. Enter coordinates manually.');
      return;
    }

    setIsLocating(true);
    setErrorMessage(null);

    navigator.geolocation.getCurrentPosition(
      (position) => {
        setLatitude(position.coords.latitude.toFixed(6));
        setLongitude(position.coords.longitude.toFixed(6));
        setGpsSource('device');
        setIsLocating(false);
      },
      (geoError) => {
        setErrorMessage(
          geoError.message || 'Unable to access device GPS. Please enter coordinates manually.'
        );
        setIsLocating(false);
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
    );
  }, []);

  const handleReset = useCallback(() => {
    if (previewUrl) {
      URL.revokeObjectURL(previewUrl);
    }
    setPhotoFile(null);
    setPreviewUrl(null);
    setExifSummary(null);
    setLatitude('');
    setLongitude('');
    setGpsSource(null);
    setTreeCount('1');
    setTreeId('');
    setNotes('');
    setErrorMessage(null);
    setUploadResult(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  }, [previewUrl]);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setErrorMessage(null);

    if (!photoFile) {
      setErrorMessage('Please capture or select a planting photo before submitting.');
      return;
    }

    if (!isValidCoordinate(latitude, longitude)) {
      setErrorMessage('Please provide valid GPS coordinates (latitude -90 to 90, longitude -180 to 180).');
      return;
    }

    const trimmedStewardId = stewardId.trim();
    if (!trimmedStewardId) {
      setErrorMessage('Please connect your Stellar wallet or enter your Steward ID.');
      return;
    }

    const parsedTreeCount = Number.parseInt(treeCount, 10);
    if (Number.isNaN(parsedTreeCount) || parsedTreeCount < 1) {
      setErrorMessage('Tree count must be at least 1.');
      return;
    }

    setIsSubmitting(true);

    try {
      const formData = new FormData();
      formData.append('photo', photoFile);
      formData.append('lat', latitude.trim());
      formData.append('lon', longitude.trim());
      formData.append('farmerId', trimmedStewardId);
      formData.append('region', region.trim() || 'unknown');
      formData.append('species', species);
      formData.append('treeCount', String(parsedTreeCount));

      if (treeId.trim()) {
        formData.append('treeId', treeId.trim());
      }
      if (notes.trim()) {
        formData.append('notes', notes.trim());
      }

      const response = await fetch('/api/planting/photo', {
        method: 'POST',
        body: formData,
      });

      const payload = await response.json().catch(() => ({}));

      if (!response.ok) {
        if (payload?.code === 'DUPLICATE_PHOTO') {
          setErrorMessage(
            'Duplicate photo detected. Please capture an original on-site planting photo.'
          );
        } else if (typeof payload?.distanceMeters === 'number') {
          setErrorMessage(
            `${payload.error ?? 'GPS mismatch detected.'} (${payload.distanceMeters}m from photo EXIF GPS)`
          );
        } else {
          setErrorMessage(payload?.error ?? 'Upload failed. Please try again.');
        }
        return;
      }

      setUploadResult(payload as UploadResult);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Network error while submitting planting proof.'
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-lg flex-col gap-6 px-4 py-6 pb-20 sm:py-10">
      <header className="space-y-2">
        <div className="inline-flex items-center gap-2 rounded-full bg-emerald-500/10 px-3 py-1 text-xs font-medium text-emerald-700 dark:text-emerald-300">
          <Sprout className="h-3.5 w-3.5" aria-hidden="true" />
          Steward Quick Submission
        </div>
        <h1 className="text-2xl font-bold tracking-tight text-foreground">
          Submit Planting Proof
        </h1>
        <p className="text-sm text-muted-foreground">
          Capture a geotagged planting photo to verify ecological impact and earn Stellar CARBON
          rewards.
        </p>
      </header>

      {errorMessage && (
        <div
          role="alert"
          aria-live="assertive"
          className="flex items-start gap-3 rounded-xl border border-destructive/40 bg-destructive/10 p-4 text-sm text-destructive"
        >
          <AlertCircle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
          <p>{errorMessage}</p>
        </div>
      )}

      {uploadResult ? (
        <section
          aria-live="polite"
          className="space-y-5 rounded-2xl border border-emerald-500/30 bg-emerald-500/5 p-6"
        >
          <div className="flex items-start gap-3">
            <CheckCircle2 className="mt-0.5 h-6 w-6 shrink-0 text-emerald-600" aria-hidden="true" />
            <div className="space-y-1">
              <h2 className="text-lg font-semibold text-foreground">Planting Proof Submitted</h2>
              <p className="text-sm text-muted-foreground">{uploadResult.message}</p>
            </div>
          </div>

          <dl className="space-y-2 rounded-xl bg-background/80 p-4 text-xs">
            {uploadResult.ipfsCid && (
              <div className="flex flex-col gap-0.5">
                <dt className="font-medium text-muted-foreground">IPFS CID</dt>
                <dd className="break-all font-mono text-foreground">{uploadResult.ipfsCid}</dd>
              </div>
            )}
            <div className="flex flex-col gap-0.5">
              <dt className="font-medium text-muted-foreground">Submitted Coordinates</dt>
              <dd className="font-mono text-foreground">
                {latitude}, {longitude}
              </dd>
            </div>
            <div className="flex flex-col gap-0.5">
              <dt className="font-medium text-muted-foreground">Species &amp; Count</dt>
              <dd className="text-foreground">
                {species} &times; {treeCount}
              </dd>
            </div>
          </dl>

          <div className="flex flex-col gap-3 sm:flex-row">
            <button
              type="button"
              onClick={handleReset}
              className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-emerald-700"
            >
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
              Submit Another Planting
            </button>
            {stewardId.trim() && (
              <Link
                href={`/steward/${encodeURIComponent(stewardId.trim())}`}
                className="inline-flex min-h-[44px] flex-1 items-center justify-center rounded-xl border border-border bg-background px-4 py-2.5 text-sm font-medium text-foreground hover:bg-muted"
              >
                View Steward Portfolio
              </Link>
            )}
          </div>
        </section>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-6" noValidate>
          {/* Step 1: Photo Capture & EXIF Extraction */}
          <section className="space-y-3 rounded-2xl border border-border bg-card p-4 shadow-xs">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-foreground">1. Planting Photo</h2>
              {isExtractingExif && (
                <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  Reading EXIF…
                </span>
              )}
            </div>

            <input
              ref={fileInputRef}
              id="planting-photo-input"
              type="file"
              accept="image/*"
              capture="environment"
              onChange={handlePhotoChange}
              className="sr-only"
              aria-label="Capture or upload planting photo"
            />

            {previewUrl ? (
              <div className="space-y-3">
                <div className="relative overflow-hidden rounded-xl border border-border bg-muted">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={previewUrl}
                    alt="Selected planting preview"
                    className="max-h-64 w-full object-cover"
                  />
                </div>
                <div className="flex items-center justify-between gap-2">
                  <p className="truncate text-xs text-muted-foreground">{photoFile?.name}</p>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="min-h-[36px] rounded-lg border border-border px-3 py-1.5 text-xs font-medium text-foreground hover:bg-muted"
                  >
                    Retake / Change
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="flex min-h-[160px] w-full flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-border bg-muted/30 p-6 text-center transition-colors hover:border-emerald-500/60 hover:bg-emerald-500/5"
              >
                <Camera className="h-8 w-8 text-emerald-600" aria-hidden="true" />
                <span className="text-sm font-medium text-foreground">
                  Tap to take photo or choose from gallery
                </span>
                <span className="text-xs text-muted-foreground">
                  EXIF GPS &amp; timestamp are extracted automatically (max 15 MB)
                </span>
              </button>
            )}

            {exifSummary && (exifSummary.latitude !== undefined || exifSummary.cameraModel) && (
              <div
                data-testid="exif-summary"
                className="rounded-xl bg-emerald-500/10 px-3 py-2 text-xs text-emerald-800 dark:text-emerald-200"
              >
                {exifSummary.latitude !== undefined && exifSummary.longitude !== undefined ? (
                  <p className="font-medium">
                    EXIF GPS detected: {exifSummary.latitude.toFixed(6)},{' '}
                    {exifSummary.longitude.toFixed(6)}
                  </p>
                ) : (
                  <p>No EXIF GPS embedded in photo — use device GPS or enter coordinates below.</p>
                )}
                {exifSummary.cameraModel && (
                  <p className="mt-0.5 opacity-80">Device: {exifSummary.cameraModel}</p>
                )}
              </div>
            )}
          </section>

          {/* Step 2: GPS Coordinates */}
          <section className="space-y-3 rounded-2xl border border-border bg-card p-4 shadow-xs">
            <div className="flex items-center justify-between gap-2">
              <h2 className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
                <MapPin className="h-4 w-4 text-emerald-600" aria-hidden="true" />
                2. GPS Coordinates
              </h2>
              <button
                type="button"
                onClick={handleUseDeviceGps}
                disabled={isLocating}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-emerald-600/10 px-3 py-1.5 text-xs font-medium text-emerald-700 hover:bg-emerald-600/20 disabled:opacity-50 dark:text-emerald-300"
              >
                {isLocating ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Compass className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                Use Current GPS
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label htmlFor="gps-lat" className="text-xs font-medium text-muted-foreground">
                  Latitude
                </label>
                <input
                  id="gps-lat"
                  name="lat"
                  type="text"
                  inputMode="decimal"
                  value={latitude}
                  onChange={(e) => {
                    setLatitude(e.target.value);
                    setGpsSource('manual');
                  }}
                  placeholder="e.g. 6.524379"
                  required
                  className="min-h-[44px] w-full rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground focus:border-emerald-500 focus:outline-none"
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="gps-lon" className="text-xs font-medium text-muted-foreground">
                  Longitude
                </label>
                <input
                  id="gps-lon"
                  name="lon"
                  type="text"
                  inputMode="decimal"
                  value={longitude}
                  onChange={(e) => {
                    setLongitude(e.target.value);
                    setGpsSource('manual');
                  }}
                  placeholder="e.g. 3.379206"
                  required
                  className="min-h-[44px] w-full rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground focus:border-emerald-500 focus:outline-none"
                />
              </div>
            </div>

            {gpsSource && (
              <p className="text-xs text-muted-foreground">
                Source:{' '}
                {gpsSource === 'exif'
                  ? 'Photo EXIF metadata'
                  : gpsSource === 'device'
                    ? 'Device GPS sensor'
                    : 'Manual entry'}
              </p>
            )}
          </section>

          {/* Step 3: Planting & Steward Metadata */}
          <section className="space-y-4 rounded-2xl border border-border bg-card p-4 shadow-xs">
            <h2 className="text-sm font-semibold text-foreground">3. Planting Metadata</h2>

            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <label htmlFor="steward-id" className="text-xs font-medium text-muted-foreground">
                  Steward Stellar Address / ID
                </label>
                {!wallet && (
                  <button
                    type="button"
                    onClick={() => connect('freighter', 'testnet')}
                    disabled={walletLoading}
                    className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 hover:underline disabled:opacity-50 dark:text-emerald-300"
                  >
                    <Wallet className="h-3.5 w-3.5" aria-hidden="true" />
                    {walletLoading ? 'Connecting…' : 'Connect Freighter'}
                  </button>
                )}
              </div>
              <input
                id="steward-id"
                name="farmerId"
                type="text"
                value={stewardId}
                onChange={(e) => setStewardId(e.target.value)}
                placeholder="G... Stellar public key or steward ID"
                required
                className="min-h-[44px] w-full rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground focus:border-emerald-500 focus:outline-none"
              />
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <label htmlFor="species" className="text-xs font-medium text-muted-foreground">
                  Tree Species
                </label>
                <select
                  id="species"
                  name="species"
                  value={species}
                  onChange={(e) => setSpecies(e.target.value)}
                  className="min-h-[44px] w-full rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground focus:border-emerald-500 focus:outline-none"
                >
                  {SPECIES_OPTIONS.map((option) => (
                    <option key={option} value={option}>
                      {option}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1">
                <label htmlFor="tree-count" className="text-xs font-medium text-muted-foreground">
                  Trees Planted
                </label>
                <input
                  id="tree-count"
                  name="treeCount"
                  type="number"
                  min={1}
                  max={10000}
                  value={treeCount}
                  onChange={(e) => setTreeCount(e.target.value)}
                  required
                  className="min-h-[44px] w-full rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground focus:border-emerald-500 focus:outline-none"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <label htmlFor="region" className="text-xs font-medium text-muted-foreground">
                  Region / Plot Name
                </label>
                <input
                  id="region"
                  name="region"
                  type="text"
                  value={region}
                  onChange={(e) => setRegion(e.target.value)}
                  placeholder="e.g. Cross River Plot B"
                  className="min-h-[44px] w-full rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground focus:border-emerald-500 focus:outline-none"
                />
              </div>

              <div className="space-y-1">
                <label htmlFor="tree-id" className="text-xs font-medium text-muted-foreground">
                  Tree Tag ID (optional)
                </label>
                <input
                  id="tree-id"
                  name="treeId"
                  type="text"
                  value={treeId}
                  onChange={(e) => setTreeId(e.target.value)}
                  placeholder="e.g. TREE-2026-042"
                  className="min-h-[44px] w-full rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground focus:border-emerald-500 focus:outline-none"
                />
              </div>
            </div>

            <div className="space-y-1">
              <label htmlFor="notes" className="text-xs font-medium text-muted-foreground">
                Field Notes (optional)
              </label>
              <textarea
                id="notes"
                name="notes"
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Soil condition, shade cover, or community plot notes"
                className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground focus:border-emerald-500 focus:outline-none"
              />
            </div>
          </section>

          <button
            type="submit"
            disabled={isSubmitting || isExtractingExif}
            className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 px-5 py-3 text-base font-semibold text-white shadow-sm transition-colors hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {isSubmitting ? (
              <>
                <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
                Uploading &amp; Verifying…
              </>
            ) : (
              <>
                <Upload className="h-5 w-5" aria-hidden="true" />
                Submit Planting Proof
              </>
            )}
          </button>
        </form>
      )}
    </main>
  );
}
