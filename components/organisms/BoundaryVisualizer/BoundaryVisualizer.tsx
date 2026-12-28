'use client';

/**
 * BoundaryVisualizer
 *
 * Organism component for uploading, parsing, validating, and visualizing
 * KML / GeoJSON drone flight logs and plot perimeter boundaries, with
 * deterministic Soroban commitment generation and expected-perimeter checks.
 */

import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
  type JSX,
} from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Compass,
  Copy,
  FileCode2,
  Layers,
  MapPin,
  Maximize2,
  Mountain,
  Navigation,
  RotateCcw,
  ShieldCheck,
  Trash2,
  Upload,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@/components/atoms/Alert';
import { Badge } from '@/components/atoms/Badge';
import { Button } from '@/components/atoms/Button';
import { Skeleton, SkeletonText } from '@/components/atoms/Skeleton';
import { Text } from '@/components/atoms/Text';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/molecules/Card';
import {
  compareBoundaryWithExpected,
  DEFAULT_MAX_FLIGHT_LOG_BYTES,
  FlightLogParseError,
  parseFlightLog,
  type BoundaryComparisonResult,
  type BoundaryPolygon,
  type Coordinate3D,
  type ParsedFlightLog,
} from '@/lib/geo/flightLogParser';
import { getDistance } from '@/lib/geo/distance';
import { lngDelta } from '@/lib/geo/polygon';
import type { NetworkType } from '@/lib/types/wallet';
import { cn } from '@/lib/utils';
import { BoundaryVisualizerErrorBoundary } from './BoundaryVisualizerErrorBoundary';

export interface PerimeterVerificationPayload {
  projectId?: string;
  plotName?: string;
  network: NetworkType;
  contractId?: string;
  perimeterCommitmentHash: string;
  regionGeohash: string;
  areaHectares: number;
  perimeterMeters: number;
  inExpectedBoundary: boolean | null;
  parsedLog: ParsedFlightLog;
  /** Original upload text, sent to the server for independent reparsing. */
  sourceContent: string;
}

export interface PerimeterVerificationReceipt {
  transactionHash: string;
  verifiedAt?: string;
  message?: string;
}

export interface BoundaryVisualizerProps {
  /** Optional project identifier for audit/contract context. */
  projectId?: string;
  /** Optional plot name displayed in header and canvas metadata. */
  plotName?: string;
  /** Optional expected plot perimeter ring in [lat, lng] order for cross-checking. */
  expectedBoundary?: [number, number][];
  /** Optional initial KML or GeoJSON content to parse on mount/update. */
  initialContent?: string;
  /** Optional filename hint associated with initialContent. */
  initialFileName?: string;
  /** Maximum upload byte size (default 10 MB). */
  maxFileSizeBytes?: number;
  /** Optional Soroban Location Proof / Verifier contract address. */
  contractId?: string;
  /** Target Stellar network (defaults to testnet). */
  network?: NetworkType;
  /** Called whenever a flight log is parsed successfully. */
  onParsed?: (parsed: ParsedFlightLog) => void;
  /** Optional async handler to anchor/verify perimeter commitment on Stellar/Soroban. */
  onVerifyPerimeter?: (
    payload: PerimeterVerificationPayload
  ) => Promise<PerimeterVerificationReceipt>;
  /** Additional CSS classes for the outer wrapper. */
  className?: string;
}

type LayerVisibility = {
  boundaries: boolean;
  expected: boolean;
  tracks: boolean;
  waypoints: boolean;
  labels: boolean;
};

interface SvgPoint {
  x: number;
  y: number;
  coord: Coordinate3D;
  label?: string;
}

interface ProjectionContext {
  width: number;
  height: number;
  baseLng: number;
  centerX: number;
  centerY: number;
  scale: number;
  cosMeanLat: number;
  metersPerSvgUnit: number;
  project: (lat: number, lng: number) => { x: number; y: number };
}

const SVG_WIDTH = 640;
const SVG_HEIGHT = 400;
const SVG_PADDING = 44;

const SAMPLE_KML = `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2" xmlns:gx="http://www.google.com/kml/ext/2.2">
  <Document>
    <name>Jigawa Restoration Plot A</name>
    <Placemark>
      <name>Plot Perimeter</name>
      <Polygon>
        <outerBoundaryIs>
          <LinearRing>
            <coordinates>
              9.349000,12.154000,340
              9.351200,12.154000,342
              9.351200,12.155800,344
              9.349000,12.155800,341
              9.349000,12.154000,340
            </coordinates>
          </LinearRing>
        </outerBoundaryIs>
      </Polygon>
    </Placemark>
    <Placemark>
      <name>Drone Canopy Sweep</name>
      <gx:Track>
        <when>2026-11-15T09:00:00Z</when>
        <gx:coord>9.3492 12.1542 415</gx:coord>
        <when>2026-11-15T09:01:30Z</when>
        <gx:coord>9.3510 12.1542 418</gx:coord>
        <when>2026-11-15T09:03:00Z</when>
        <gx:coord>9.3510 12.1556 422</gx:coord>
        <when>2026-11-15T09:04:30Z</when>
        <gx:coord>9.3492 12.1556 420</gx:coord>
      </gx:Track>
    </Placemark>
    <Placemark>
      <name>Home Launchpad</name>
      <Point>
        <coordinates>9.349200,12.154200,340</coordinates>
      </Point>
    </Placemark>
  </Document>
</kml>`;

const SAMPLE_GEOJSON = JSON.stringify(
  {
    type: 'FeatureCollection',
    name: 'Katsina Sahel Buffer Survey',
    features: [
      {
        type: 'Feature',
        properties: { name: 'Verified Plot Boundary' },
        geometry: {
          type: 'Polygon',
          coordinates: [
            [
              [7.601, 12.988, 460],
              [7.6032, 12.9882, 462],
              [7.6035, 12.9901, 465],
              [7.6012, 12.9903, 463],
              [7.601, 12.988, 460],
            ],
          ],
        },
      },
      {
        type: 'Feature',
        properties: {
          name: 'Survey Grid Track',
          coordTimes: [
            '2026-11-18T07:30:00Z',
            '2026-11-18T07:31:15Z',
            '2026-11-18T07:32:30Z',
            '2026-11-18T07:33:45Z',
          ],
        },
        geometry: {
          type: 'LineString',
          coordinates: [
            [7.6012, 12.9884, 520],
            [7.603, 12.9885, 525],
            [7.6031, 12.9899, 528],
            [7.6014, 12.9898, 522],
          ],
        },
      },
      {
        type: 'Feature',
        properties: { name: 'RTK Checkpoint' },
        geometry: {
          type: 'Point',
          coordinates: [7.6022, 12.9892, 462],
        },
      },
    ],
  },
  null,
  2
);

function buildProjectionContext(
  parsed: ParsedFlightLog,
  expectedBoundary: [number, number][] | undefined,
  zoom: number
): ProjectionContext {
  const coords: Coordinate3D[] = [
    ...parsed.boundaries.flatMap((b) => b.outerRing),
    ...(parsed.derivedBoundary ? parsed.derivedBoundary.outerRing : []),
    ...parsed.tracks.flatMap((t) => t.waypoints),
    ...parsed.waypoints.map((w) => w.coordinate),
    ...(expectedBoundary ? expectedBoundary.map(([lat, lng]) => ({ lat, lng })) : []),
  ];

  const baseLng = coords[0]?.lng ?? 0;
  const meanLat = coords.length > 0 ? coords.reduce((acc, c) => acc + c.lat, 0) / coords.length : 0;
  const cosMeanLat = Math.max(Math.cos((meanLat * Math.PI) / 180), 0.1);

  const rawPoints = coords.map((c) => ({
    x: (baseLng + lngDelta(c.lng, baseLng)) * cosMeanLat,
    y: c.lat,
  }));

  const xs = rawPoints.map((p) => p.x);
  const ys = rawPoints.map((p) => p.y);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);

  const spanX = Math.max(maxX - minX, 0.0002);
  const spanY = Math.max(maxY - minY, 0.0002);

  const usableW = SVG_WIDTH - SVG_PADDING * 2;
  const usableH = SVG_HEIGHT - SVG_PADDING * 2;
  const baseScale = Math.min(usableW / spanX, usableH / spanY);
  const scale = baseScale * zoom;

  const centerX = (minX + maxX) / 2;
  const centerY = (minY + maxY) / 2;

  const project = (lat: number, lng: number): { x: number; y: number } => {
    const px = (baseLng + lngDelta(lng, baseLng)) * cosMeanLat;
    const py = lat;
    return {
      x: SVG_WIDTH / 2 + (px - centerX) * scale,
      y: SVG_HEIGHT / 2 - (py - centerY) * scale,
    };
  };

  // Approximate meters per SVG unit along latitude
  const leftLat = meanLat;
  const rightLng = normalizeLngOrClamp(baseLng + 1 / (cosMeanLat * scale));
  const oneUnitMeters = getDistance(leftLat, baseLng, leftLat, rightLng);

  return {
    width: SVG_WIDTH,
    height: SVG_HEIGHT,
    baseLng,
    centerX,
    centerY,
    scale,
    cosMeanLat,
    metersPerSvgUnit: Number.isFinite(oneUnitMeters) && oneUnitMeters > 0 ? oneUnitMeters : 1,
    project,
  };
}

function normalizeLngOrClamp(lng: number): number {
  let v = lng;
  while (v > 180) v -= 360;
  while (v < -180) v += 360;
  return v;
}

function formatScaleDistance(meters: number): { label: string; widthPx: number } {
  const candidates = [10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10000];
  const targetMeters = meters * 90;
  let chosen = candidates[0];
  for (const c of candidates) {
    if (c <= targetMeters) {
      chosen = c;
    }
  }
  const widthPx = Math.max(28, Math.min(130, chosen / Math.max(meters, 0.01)));
  const label = chosen >= 1000 ? `${chosen / 1000} km` : `${chosen} m`;
  return { label, widthPx };
}

function formatDistance(meters: number): string {
  if (meters >= 1000) {
    return `${(meters / 1000).toFixed(2)} km`;
  }
  return `${Math.round(meters).toLocaleString()} m`;
}

function formatCoord(value: number, pos: string, neg: string): string {
  return `${Math.abs(value).toFixed(6)}° ${value >= 0 ? pos : neg}`;
}

function ringsToSvgPath(
  outer: Coordinate3D[],
  inners: Coordinate3D[][],
  project: (lat: number, lng: number) => { x: number; y: number }
): string {
  const encodeRing = (ring: Coordinate3D[]): string => {
    if (ring.length === 0) return '';
    return (
      ring
        .map((pt, idx) => {
          const p = project(pt.lat, pt.lng);
          return `${idx === 0 ? 'M' : 'L'}${p.x.toFixed(2)},${p.y.toFixed(2)}`;
        })
        .join(' ') + ' Z'
    );
  };

  return [encodeRing(outer), ...inners.map(encodeRing)].filter(Boolean).join(' ');
}

function BoundaryVisualizerInner({
  projectId,
  plotName,
  expectedBoundary,
  initialContent,
  initialFileName,
  maxFileSizeBytes = DEFAULT_MAX_FLIGHT_LOG_BYTES,
  contractId,
  network = 'testnet',
  onParsed,
  onVerifyPerimeter,
  className,
}: BoundaryVisualizerProps): JSX.Element {
  const titleId = useId();
  const fileInputId = useId();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [isParsing, setIsParsing] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [parsedLog, setParsedLog] = useState<ParsedFlightLog | null>(null);
  const [sourceContent, setSourceContent] = useState<string | null>(null);
  const [parseError, setParseError] = useState<{ code?: string; message: string } | null>(null);

  const [zoom, setZoom] = useState(1);
  const [selectedPoint, setSelectedPoint] = useState<SvgPoint | null>(null);
  const [layers, setLayers] = useState<LayerVisibility>({
    boundaries: true,
    expected: true,
    tracks: true,
    waypoints: true,
    labels: true,
  });

  const [verifyStatus, setVerifyStatus] = useState<'idle' | 'verifying' | 'prepared' | 'verified' | 'error'>(
    'idle'
  );
  const [verifyMessage, setVerifyMessage] = useState<string | null>(null);
  const [verifyTxHash, setVerifyTxHash] = useState<string | null>(null);
  const [copiedHash, setCopiedHash] = useState(false);

  const processRawContent = useCallback(
    (content: string, fileName?: string) => {
      setSourceContent(content);
      setIsParsing(true);
      setParseError(null);
      setSelectedPoint(null);
      setVerifyStatus('idle');
      setVerifyMessage(null);
      setVerifyTxHash(null);

      try {
        const result = parseFlightLog(content, {
          fileName,
          maxBytes: maxFileSizeBytes,
        });
        setParsedLog(result);
        setZoom(1);
        onParsed?.(result);
      } catch (err: unknown) {
        setParsedLog(null);
        if (err instanceof FlightLogParseError) {
          setParseError({ code: err.code, message: err.message });
        } else {
          setParseError({
            message: err instanceof Error ? err.message : 'Unable to parse drone flight log.',
          });
        }
      } finally {
        setIsParsing(false);
      }
    },
    [maxFileSizeBytes, onParsed]
  );

  useEffect(() => {
    if (initialContent && initialContent.trim().length > 0) {
      processRawContent(initialContent, initialFileName);
    }
  }, [initialContent, initialFileName, processRawContent]);

  const handleFile = useCallback(
    async (file: File) => {
      const lower = file.name.toLowerCase();
      const validExt =
        lower.endsWith('.kml') || lower.endsWith('.geojson') || lower.endsWith('.json');
      if (!validExt) {
        setParsedLog(null);
        setParseError({
          code: 'UNSUPPORTED_FORMAT',
          message: `Unsupported file "${file.name}". Please upload a .kml, .geojson, or .json drone flight log.`,
        });
        return;
      }

      if (file.size === 0) {
        setParsedLog(null);
        setParseError({
          code: 'EMPTY_INPUT',
          message: 'Selected flight log file is empty.',
        });
        return;
      }

      if (file.size > maxFileSizeBytes) {
        setParsedLog(null);
        setParseError({
          code: 'FILE_TOO_LARGE',
          message: `File exceeds maximum allowed size of ${(maxFileSizeBytes / (1024 * 1024)).toFixed(1)} MB.`,
        });
        return;
      }

      setIsParsing(true);
      setParseError(null);
      try {
        const text =
          typeof file.text === 'function'
            ? await file.text()
            : await new Promise<string>((resolve, reject) => {
                const reader = new FileReader();
                reader.onload = () => resolve(String(reader.result ?? ''));
                reader.onerror = () => reject(new Error('Failed to read selected file.'));
                reader.readAsText(file);
              });
        processRawContent(text, file.name);
      } catch (err: unknown) {
        setIsParsing(false);
        setParsedLog(null);
        setParseError({
          message: err instanceof Error ? err.message : 'Failed to read selected file.',
        });
      }
    },
    [maxFileSizeBytes, processRawContent]
  );

  const handleFileInputChange = (e: ChangeEvent<HTMLInputElement>): void => {
    const file = e.target.files?.[0];
    if (file) {
      void handleFile(file);
    }
    e.target.value = '';
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>): void => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      void handleFile(file);
    }
  };

  const handleReset = (): void => {
    setParsedLog(null);
    setSourceContent(null);
    setParseError(null);
    setSelectedPoint(null);
    setZoom(1);
    setVerifyStatus('idle');
    setVerifyMessage(null);
    setVerifyTxHash(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const primaryBoundary: BoundaryPolygon | null = useMemo(() => {
    if (!parsedLog) return null;
    return parsedLog.boundaries[0] ?? parsedLog.derivedBoundary;
  }, [parsedLog]);

  const comparison: BoundaryComparisonResult | null = useMemo(() => {
    if (!primaryBoundary || !expectedBoundary || expectedBoundary.length < 3) {
      return null;
    }
    return compareBoundaryWithExpected(primaryBoundary, expectedBoundary);
  }, [primaryBoundary, expectedBoundary]);

  const projection = useMemo(() => {
    if (!parsedLog) return null;
    return buildProjectionContext(parsedLog, expectedBoundary, zoom);
  }, [parsedLog, expectedBoundary, zoom]);

  const scaleBar = useMemo(() => {
    if (!projection) return null;
    return formatScaleDistance(projection.metersPerSvgUnit);
  }, [projection]);

  const handleVerifyPerimeter = async (): Promise<void> => {
    if (!parsedLog) return;
    setVerifyStatus('verifying');
    setVerifyMessage(null);
    setVerifyTxHash(null);

    const payload: PerimeterVerificationPayload = {
      projectId,
      plotName: plotName ?? parsedLog.documentName,
      network,
      contractId,
      perimeterCommitmentHash: parsedLog.perimeterCommitmentHash,
      regionGeohash: parsedLog.regionGeohash,
      areaHectares: parsedLog.metrics.totalAreaHectares,
      perimeterMeters: parsedLog.metrics.totalPerimeterMeters,
      inExpectedBoundary: comparison ? comparison.status !== 'disjoint' : null,
      parsedLog,
      sourceContent: sourceContent ?? '',
    };

    try {
      if (onVerifyPerimeter) {
        const receipt = await onVerifyPerimeter(payload);
        if (!receipt.transactionHash || !/^[0-9a-f]{64}$/i.test(receipt.transactionHash)) {
          throw new Error('Verifier did not return a confirmed Stellar transaction hash.');
        }
        setVerifyStatus('verified');
        setVerifyTxHash(receipt.transactionHash);
        setVerifyMessage(
          receipt.message ?? 'Plot perimeter commitment verified against Stellar/Soroban.'
        );
      } else {
        // Preparing a payload is not an on-chain verification. Only the injected
        // verifier callback can produce a verified state and transaction receipt.
        setVerifyStatus('prepared');
        setVerifyMessage(
          `Commitment prepared for Stellar ${network}; no Soroban verifier is connected, so no transaction was submitted.`
        );
      }
    } catch (err: unknown) {
      setVerifyStatus('error');
      setVerifyMessage(
        err instanceof Error ? err.message : 'Failed to verify plot perimeter on Stellar.'
      );
    }
  };

  const handleCopyCommitment = async (): Promise<void> => {
    if (!parsedLog || typeof navigator === 'undefined' || !navigator.clipboard) {
      return;
    }
    try {
      await navigator.clipboard.writeText(parsedLog.perimeterCommitmentHash);
      setCopiedHash(true);
      setTimeout(() => setCopiedHash(false), 2000);
    } catch {
      // Clipboard may be unavailable in restricted contexts; ignore silently.
    }
  };

  const toggleLayer = (key: keyof LayerVisibility): void => {
    setLayers((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const allBoundaries = useMemo(() => {
    if (!parsedLog) return [];
    if (parsedLog.boundaries.length > 0) return parsedLog.boundaries;
    return parsedLog.derivedBoundary ? [parsedLog.derivedBoundary] : [];
  }, [parsedLog]);

  return (
    <section
      aria-labelledby={titleId}
      className={cn(
        'space-y-6 rounded-2xl border border-slate-200 bg-white/85 p-5 shadow-sm backdrop-blur-xl dark:border-slate-800 dark:bg-slate-950/85',
        className
      )}
    >
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2
              id={titleId}
              className="flex items-center gap-2 text-lg font-semibold text-foreground"
            >
              <Compass className="h-5 w-5 text-stellar-blue" aria-hidden="true" />
              Drone Flight Log &amp; Plot Boundary Visualizer
            </h2>
            {parsedLog && (
              <Badge variant="outline" className="uppercase">
                {parsedLog.format}
              </Badge>
            )}
            {projectId && (
              <Badge variant="secondary" className="font-mono text-xs">
                {projectId}
              </Badge>
            )}
          </div>
          <p className="text-xs text-muted-foreground">
            Upload a KML or GeoJSON drone flight log to map plot perimeter polygons, inspect
            telemetry, and generate a deterministic perimeter commitment for downstream verification.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => processRawContent(SAMPLE_KML, 'sample-jigawa-survey.kml')}
            disabled={isParsing}
          >
            <FileCode2 className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
            Sample KML
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => processRawContent(SAMPLE_GEOJSON, 'sample-katsina-survey.geojson')}
            disabled={isParsing}
          >
            <FileCode2 className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
            Sample GeoJSON
          </Button>
          {parsedLog && (
            <Button type="button" variant="ghost" size="sm" onClick={handleReset}>
              <Trash2 className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
              Clear
            </Button>
          )}
        </div>
      </div>

      {/* Upload Dropzone */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={handleDrop}
        className={cn(
          'rounded-xl border-2 border-dashed p-5 text-center transition-colors',
          isDragging
            ? 'border-stellar-blue bg-stellar-blue/10'
            : 'border-border bg-muted/20 hover:border-stellar-blue/60'
        )}
      >
        <input
          ref={fileInputRef}
          id={fileInputId}
          type="file"
          accept=".kml,.geojson,.json,application/vnd.google-earth.kml+xml,application/geo+json,application/json"
          onChange={handleFileInputChange}
          className="sr-only"
          disabled={isParsing}
          aria-label="Upload KML or GeoJSON drone flight log"
        />
        <div className="flex flex-col items-center gap-2 sm:flex-row sm:justify-between sm:text-left">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-stellar-blue/10 text-stellar-blue">
              <Upload className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <p className="text-sm font-medium text-foreground">
                {parsedLog?.fileName
                  ? `Loaded: ${parsedLog.fileName}`
                  : 'Drop a .kml or .geojson drone flight log here'}
              </p>
              <p className="text-xs text-muted-foreground">
                Supports OGC KML polygons, gx:Track telemetry, and RFC 7946 GeoJSON (max{' '}
                {(maxFileSizeBytes / (1024 * 1024)).toFixed(0)} MB)
              </p>
            </div>
          </div>

          <Button
            type="button"
            stellar="primary"
            size="sm"
            onClick={() => fileInputRef.current?.click()}
            disabled={isParsing}
          >
            {isParsing ? 'Parsing...' : 'Select Flight Log'}
          </Button>
        </div>
      </div>

      {/* Loading State */}
      {isParsing && (
        <div role="status" aria-live="polite" className="space-y-4 rounded-xl border p-5">
          <div className="flex items-center gap-2 text-sm font-medium text-stellar-blue">
            <span className="h-4 w-4 animate-spin rounded-full border-2 border-stellar-blue border-t-transparent" />
            Parsing flight log and computing plot perimeter...
          </div>
          <Skeleton className="h-64 w-full rounded-xl" />
          <SkeletonText lines={2} />
        </div>
      )}

      {/* Parse / Validation Error Alert */}
      {parseError && !isParsing && (
        <Alert variant="destructive" role="alert">
          <div className="flex flex-wrap items-center gap-2">
            <AlertTitle className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
              Flight Log Validation Error
            </AlertTitle>
            {parseError.code && (
              <Badge variant="outline" className="border-destructive/40 font-mono text-[10px]">
                {parseError.code}
              </Badge>
            )}
          </div>
          <AlertDescription>{parseError.message}</AlertDescription>
        </Alert>
      )}

      {/* Parsed Visualizer Content */}
      {parsedLog && projection && !isParsing && (
        <div className="space-y-5">
          {/* Non-blocking Warnings */}
          {parsedLog.warnings.length > 0 && (
            <Alert variant="warning" role="status">
              <AlertTitle className="flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                Flight Log Notices ({parsedLog.warnings.length})
              </AlertTitle>
              <AlertDescription>
                <ul className="mt-1 list-disc space-y-0.5 pl-4 text-xs">
                  {parsedLog.warnings.map((w, idx) => (
                    <li key={`${w.code}-${idx}`}>{w.message}</li>
                  ))}
                </ul>
              </AlertDescription>
            </Alert>
          )}

          {/* Toolbar: Layer Toggles & Zoom */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div
              className="flex flex-wrap items-center gap-1.5"
              role="group"
              aria-label="Map layers"
            >
              <span className="mr-1 flex items-center gap-1 text-xs font-medium text-muted-foreground">
                <Layers className="h-3.5 w-3.5" aria-hidden="true" />
                Layers:
              </span>
              <Button
                type="button"
                size="xs"
                variant={layers.boundaries ? 'default' : 'outline'}
                aria-pressed={layers.boundaries}
                onClick={() => toggleLayer('boundaries')}
              >
                Perimeter ({allBoundaries.length})
              </Button>
              {expectedBoundary && expectedBoundary.length >= 3 && (
                <Button
                  type="button"
                  size="xs"
                  variant={layers.expected ? 'default' : 'outline'}
                  aria-pressed={layers.expected}
                  onClick={() => toggleLayer('expected')}
                >
                  Expected Plot
                </Button>
              )}
              <Button
                type="button"
                size="xs"
                variant={layers.tracks ? 'default' : 'outline'}
                aria-pressed={layers.tracks}
                onClick={() => toggleLayer('tracks')}
              >
                Flight Path ({parsedLog.tracks.length})
              </Button>
              <Button
                type="button"
                size="xs"
                variant={layers.waypoints ? 'default' : 'outline'}
                aria-pressed={layers.waypoints}
                onClick={() => toggleLayer('waypoints')}
              >
                Waypoints ({parsedLog.waypoints.length})
              </Button>
              <Button
                type="button"
                size="xs"
                variant={layers.labels ? 'default' : 'outline'}
                aria-pressed={layers.labels}
                onClick={() => toggleLayer('labels')}
              >
                Labels
              </Button>
            </div>

            <div className="flex items-center gap-1" role="group" aria-label="Zoom controls">
              <Button
                type="button"
                size="icon-xs"
                variant="outline"
                aria-label="Zoom out"
                onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))))}
              >
                <ZoomOut className="h-3.5 w-3.5" aria-hidden="true" />
              </Button>
              <span className="min-w-[3rem] text-center font-mono text-xs text-muted-foreground">
                {Math.round(zoom * 100)}%
              </span>
              <Button
                type="button"
                size="icon-xs"
                variant="outline"
                aria-label="Zoom in"
                onClick={() => setZoom((z) => Math.min(4, Number((z + 0.25).toFixed(2))))}
              >
                <ZoomIn className="h-3.5 w-3.5" aria-hidden="true" />
              </Button>
              <Button
                type="button"
                size="icon-xs"
                variant="outline"
                aria-label="Reset zoom"
                onClick={() => setZoom(1)}
              >
                <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
              </Button>
            </div>
          </div>

          {/* Interactive Vector Boundary Canvas */}
          <div className="relative overflow-hidden rounded-xl border border-stellar-blue/25 bg-slate-950 text-slate-100">
            <svg
              viewBox={`0 0 ${SVG_WIDTH} ${SVG_HEIGHT}`}
              className="h-72 w-full sm:h-80 lg:h-96"
              role="img"
              aria-label={`Plot perimeter visualization for ${plotName ?? parsedLog.documentName ?? 'uploaded flight log'}`}
            >
              <title>
                {plotName ?? parsedLog.documentName ?? 'Drone Flight Log'} Perimeter Map
              </title>
              <desc>
                {`${allBoundaries.length} boundary polygon(s), ${parsedLog.tracks.length} flight track(s), ${parsedLog.waypoints.length} waypoint(s). Total area ${parsedLog.metrics.totalAreaHectares.toFixed(2)} hectares.`}
              </desc>

              {/* Coordinate Grid */}
              <defs>
                <pattern id="bv-grid" width="40" height="40" patternUnits="userSpaceOnUse">
                  <path
                    d="M 40 0 L 0 0 0 40"
                    fill="none"
                    stroke="rgba(148, 163, 184, 0.12)"
                    strokeWidth="1"
                  />
                </pattern>
              </defs>
              <rect width={SVG_WIDTH} height={SVG_HEIGHT} fill="url(#bv-grid)" />

              {/* Expected Claimed Boundary Overlay */}
              {layers.expected && expectedBoundary && expectedBoundary.length >= 3 && (
                <path
                  d={ringsToSvgPath(
                    expectedBoundary.map(([lat, lng]) => ({ lat, lng })),
                    [],
                    projection.project
                  )}
                  fill="rgba(99, 102, 241, 0.12)"
                  stroke="#818cf8"
                  strokeWidth={2}
                  strokeDasharray="6 4"
                  data-testid="expected-boundary-path"
                />
              )}

              {/* Surveyed or Derived Boundary Polygons */}
              {layers.boundaries &&
                allBoundaries.map((boundary) => {
                  const isDerived = boundary.id === 'derived-boundary';
                  const pathD = ringsToSvgPath(
                    boundary.outerRing,
                    boundary.innerRings,
                    projection.project
                  );
                  const openVertices = boundary.outerRing.slice(0, -1);

                  return (
                    <g key={boundary.id} data-testid={`boundary-polygon-${boundary.id}`}>
                      <path
                        d={pathD}
                        fillRule="evenodd"
                        fill={isDerived ? 'rgba(245, 158, 11, 0.18)' : 'rgba(0, 179, 107, 0.22)'}
                        stroke={isDerived ? '#f59e0b' : '#00b36b'}
                        strokeWidth={2.5}
                        strokeDasharray={isDerived ? '5 4' : undefined}
                      />

                      {openVertices.map((coord, vIdx) => {
                        const pt = projection.project(coord.lat, coord.lng);
                        const label = `${boundary.name ?? boundary.id} · Vertex ${vIdx + 1}`;
                        return (
                          <circle
                            key={`${boundary.id}-v-${vIdx}`}
                            cx={pt.x}
                            cy={pt.y}
                            r={4.5}
                            fill={isDerived ? '#fbbf24' : '#34d399'}
                            stroke="#0f172a"
                            strokeWidth={1.5}
                            className="cursor-pointer transition-transform hover:scale-125"
                            tabIndex={0}
                            role="button"
                            aria-label={label}
                            onClick={() => setSelectedPoint({ x: pt.x, y: pt.y, coord, label })}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                setSelectedPoint({ x: pt.x, y: pt.y, coord, label });
                              }
                            }}
                          />
                        );
                      })}

                      {layers.labels && boundary.name && (
                        <text
                          x={projection.project(boundary.centroid.lat, boundary.centroid.lng).x}
                          y={projection.project(boundary.centroid.lat, boundary.centroid.lng).y}
                          textAnchor="middle"
                          fill="#e2e8f0"
                          fontSize="11"
                          fontWeight="600"
                        >
                          {boundary.name}
                        </text>
                      )}
                    </g>
                  );
                })}

              {/* Drone Flight Tracks */}
              {layers.tracks &&
                parsedLog.tracks.map((track) => {
                  const pts = track.waypoints.map((w) => projection.project(w.lat, w.lng));
                  const pointsAttr = pts
                    .map((p) => `${p.x.toFixed(2)},${p.y.toFixed(2)}`)
                    .join(' ');
                  const start = pts[0];
                  const end = pts[pts.length - 1];

                  return (
                    <g key={track.id} data-testid={`flight-track-${track.id}`}>
                      <polyline
                        points={pointsAttr}
                        fill="none"
                        stroke="#14b6e7"
                        strokeWidth={2.2}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                      {start && (
                        <circle
                          cx={start.x}
                          cy={start.y}
                          r={5}
                          fill="#14b6e7"
                          stroke="#ffffff"
                          strokeWidth={1.5}
                        />
                      )}
                      {end && (
                        <rect
                          x={end.x - 4}
                          y={end.y - 4}
                          width={8}
                          height={8}
                          rx={1.5}
                          fill="#38bdf8"
                          stroke="#ffffff"
                          strokeWidth={1.5}
                        />
                      )}
                    </g>
                  );
                })}

              {/* Waypoints */}
              {layers.waypoints &&
                parsedLog.waypoints.map((wp) => {
                  const pt = projection.project(wp.coordinate.lat, wp.coordinate.lng);
                  const label = wp.name ?? wp.id;
                  return (
                    <g key={wp.id} data-testid={`waypoint-${wp.id}`}>
                      <circle
                        cx={pt.x}
                        cy={pt.y}
                        r={5.5}
                        fill="#f43f5e"
                        stroke="#ffffff"
                        strokeWidth={1.5}
                        className="cursor-pointer"
                        tabIndex={0}
                        role="button"
                        aria-label={`Waypoint: ${label}`}
                        onClick={() =>
                          setSelectedPoint({ x: pt.x, y: pt.y, coord: wp.coordinate, label })
                        }
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            setSelectedPoint({ x: pt.x, y: pt.y, coord: wp.coordinate, label });
                          }
                        }}
                      />
                      {layers.labels && (
                        <text
                          x={pt.x + 8}
                          y={pt.y - 6}
                          fill="#fda4af"
                          fontSize="10"
                          fontWeight="500"
                        >
                          {label}
                        </text>
                      )}
                    </g>
                  );
                })}
            </svg>

            {/* North Compass & Scale Overlay */}
            <div className="pointer-events-none absolute top-3 right-3 flex items-center gap-1 rounded-md bg-slate-900/80 px-2 py-1 text-[11px] font-semibold text-slate-200 border border-slate-700">
              <Navigation className="h-3 w-3 text-stellar-cyan" aria-hidden="true" />N
            </div>

            {scaleBar && (
              <div className="pointer-events-none absolute bottom-3 left-3 rounded-md bg-slate-900/80 px-2.5 py-1.5 text-[11px] text-slate-200 border border-slate-700">
                <div
                  className="mb-1 h-1 border-b-2 border-l-2 border-r-2 border-slate-300"
                  style={{ width: `${scaleBar.widthPx}px` }}
                />
                <span className="font-mono">{scaleBar.label}</span>
              </div>
            )}

            {/* Legend */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800 bg-slate-900/90 px-3 py-2 text-xs text-slate-300">
              <div className="flex flex-wrap items-center gap-4">
                <span className="flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-sm bg-stellar-green" />
                  {parsedLog.boundaries.length > 0 ? 'Surveyed Perimeter' : 'Derived Perimeter'}
                </span>
                {expectedBoundary && expectedBoundary.length >= 3 && (
                  <span className="flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 rounded-sm border border-dashed border-indigo-400 bg-indigo-500/30" />
                    Expected Boundary
                  </span>
                )}
                <span className="flex items-center gap-1.5">
                  <span className="h-0.5 w-4 bg-stellar-blue" />
                  Drone Track
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-full bg-rose-500" />
                  Waypoint
                </span>
              </div>
              <span className="font-mono text-[11px] text-slate-400">
                Geohash: {parsedLog.regionGeohash}
              </span>
            </div>
          </div>

          {/* Selected Coordinate Inspector */}
          {selectedPoint && (
            <div
              role="status"
              aria-live="polite"
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-stellar-blue/30 bg-stellar-blue/5 px-3 py-2 text-xs"
            >
              <div className="flex flex-wrap items-center gap-3">
                <span className="font-semibold text-foreground">
                  {selectedPoint.label ?? 'Selected Vertex'}
                </span>
                <span className="font-mono text-muted-foreground">
                  {formatCoord(selectedPoint.coord.lat, 'N', 'S')},{' '}
                  {formatCoord(selectedPoint.coord.lng, 'E', 'W')}
                </span>
                {selectedPoint.coord.alt !== undefined && (
                  <span className="font-mono text-muted-foreground">
                    Alt: {selectedPoint.coord.alt.toFixed(1)} m
                  </span>
                )}
                {selectedPoint.coord.timestamp && (
                  <span className="text-muted-foreground">
                    Time: {selectedPoint.coord.timestamp}
                  </span>
                )}
              </div>
              <Button
                type="button"
                variant="ghost"
                size="xs"
                onClick={() => setSelectedPoint(null)}
              >
                Dismiss
              </Button>
            </div>
          )}

          {/* Metrics Grid */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            <Card className="p-3">
              <Text variant="label">Plot Area</Text>
              <p
                className="mt-1 font-mono text-base font-bold text-foreground"
                data-testid="metric-area"
              >
                {parsedLog.metrics.totalAreaHectares.toFixed(2)} ha
              </p>
              <p className="text-[11px] text-muted-foreground">
                {Math.round(parsedLog.metrics.totalAreaHectares * 10000).toLocaleString()} m²
              </p>
            </Card>

            <Card className="p-3">
              <Text variant="label">Perimeter</Text>
              <p
                className="mt-1 font-mono text-base font-bold text-foreground"
                data-testid="metric-perimeter"
              >
                {formatDistance(parsedLog.metrics.totalPerimeterMeters)}
              </p>
              <p className="text-[11px] text-muted-foreground">
                {allBoundaries.length} boundary polygon{allBoundaries.length === 1 ? '' : 's'}
              </p>
            </Card>

            <Card className="p-3">
              <Text variant="label">Flight Path</Text>
              <p
                className="mt-1 font-mono text-base font-bold text-foreground"
                data-testid="metric-flight-distance"
              >
                {formatDistance(parsedLog.metrics.totalFlightDistanceMeters)}
              </p>
              <p className="text-[11px] text-muted-foreground">
                {parsedLog.metrics.trackCount} track{parsedLog.metrics.trackCount === 1 ? '' : 's'}
              </p>
            </Card>

            <Card className="p-3">
              <Text variant="label" className="flex items-center gap-1">
                <Mountain className="h-3 w-3" aria-hidden="true" />
                Altitude
              </Text>
              <p className="mt-1 font-mono text-base font-bold text-foreground">
                {parsedLog.metrics.minAltitudeMeters !== null &&
                parsedLog.metrics.maxAltitudeMeters !== null
                  ? `${Math.round(parsedLog.metrics.minAltitudeMeters)}–${Math.round(parsedLog.metrics.maxAltitudeMeters)} m`
                  : 'N/A'}
              </p>
              <p className="text-[11px] text-muted-foreground">MSL range</p>
            </Card>

            <Card className="p-3">
              <Text variant="label" className="flex items-center gap-1">
                <MapPin className="h-3 w-3" aria-hidden="true" />
                Points
              </Text>
              <p className="mt-1 font-mono text-base font-bold text-foreground">
                {parsedLog.metrics.pointCount}
              </p>
              <p className="text-[11px] text-muted-foreground">
                {parsedLog.metrics.waypointCount} waypoint
                {parsedLog.metrics.waypointCount === 1 ? '' : 's'}
              </p>
            </Card>

            <Card className="p-3">
              <Text variant="label">Region Cell</Text>
              <p className="mt-1 font-mono text-base font-bold text-foreground">
                {parsedLog.regionGeohash}
              </p>
              <p className="text-[11px] text-muted-foreground">Geohash-5</p>
            </Card>
          </div>

          {/* Expected Boundary Comparison & Soroban Perimeter Verification */}
          <Card>
            <CardHeader className="pb-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <CardTitle className="flex items-center gap-2 text-base">
                    <ShieldCheck className="h-4 w-4 text-stellar-green" aria-hidden="true" />
                    Plot Perimeter &amp; Soroban Commitment
                  </CardTitle>
                  <CardDescription>
                    Deterministic 32-byte SHA-256 perimeter commitment for Stellar {network}{' '}
                    verification.
                  </CardDescription>
                </div>

                {comparison && (
                  <Badge
                    variant={
                      comparison.status === 'within_tolerance'
                        ? 'success'
                        : comparison.status === 'variance_detected'
                          ? 'secondary'
                          : 'destructive'
                    }
                    data-testid="boundary-comparison-badge"
                  >
                    {comparison.status === 'within_tolerance'
                      ? `Perimeter Match (${comparison.areaVariancePercent.toFixed(1)}% diff)`
                      : comparison.status === 'variance_detected'
                        ? `Area Variance (${comparison.areaVariancePercent.toFixed(1)}%)`
                        : 'Outside Expected Boundary'}
                  </Badge>
                )}
              </div>
            </CardHeader>

            <CardContent className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-muted/30 px-3 py-2">
                <div className="min-w-0 flex-1">
                  <p className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                    Perimeter Commitment (BytesN&lt;32&gt;)
                  </p>
                  <p
                    className="truncate font-mono text-xs text-foreground"
                    data-testid="perimeter-commitment-hash"
                  >
                    {parsedLog.perimeterCommitmentHash}
                  </p>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  onClick={() => void handleCopyCommitment()}
                  aria-label="Copy perimeter commitment hash"
                >
                  <Copy className="mr-1 h-3 w-3" aria-hidden="true" />
                  {copiedHash ? 'Copied' : 'Copy'}
                </Button>
              </div>

              {contractId && (
                <p className="font-mono text-xs text-muted-foreground">
                  Soroban Contract ({network}): {contractId}
                </p>
              )}

              <div className="flex flex-wrap items-center gap-3">
                <Button
                  type="button"
                  stellar="success"
                  size="sm"
                  onClick={() => void handleVerifyPerimeter()}
                  disabled={verifyStatus === 'verifying'}
                >
                  {verifyStatus === 'verifying' ? (
                    <>
                      <RotateCcw className="mr-1.5 h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      Verifying on {network}...
                    </>
                  ) : (
                    <>
                      <CheckCircle2 className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                      {onVerifyPerimeter ? 'Verify Plot Perimeter on Stellar' : 'Prepare Perimeter Commitment'}
                    </>
                  )}
                </Button>

                {(verifyStatus === 'verified' || verifyStatus === 'prepared') && verifyMessage && (
                  <p role="status" className={cn(
                      'text-xs font-medium',
                      verifyStatus === 'verified' ? 'text-stellar-green' : 'text-muted-foreground'
                    )}>
                    {verifyMessage}
                    {verifyTxHash ? ` (Tx: ${verifyTxHash})` : ''}
                  </p>
                )}

                {verifyStatus === 'error' && verifyMessage && (
                  <p role="alert" className="text-xs font-medium text-destructive">
                    {verifyMessage}
                  </p>
                )}
              </div>
            </CardContent>
          </Card>
        </div>
      )}
    </section>
  );
}

export function BoundaryVisualizer(props: BoundaryVisualizerProps): JSX.Element {
  return (
    <BoundaryVisualizerErrorBoundary className={props.className}>
      <BoundaryVisualizerInner {...props} />
    </BoundaryVisualizerErrorBoundary>
  );
}

BoundaryVisualizer.displayName = 'BoundaryVisualizer';
