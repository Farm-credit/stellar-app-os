import { sha256 } from '@noble/hashes/sha256';
import { bytesToHex } from '@noble/hashes/utils';
import { getDistance } from '@/lib/geo/distance';
import { encodeGeohash } from '@/lib/geo/geohash';
import {
  buildClosedRing,
  computePolygonAreaHectares,
  lngDelta,
  normalizeLng,
  polygonIntersectsPolygon,
} from '@/lib/geo/polygon';
import type { LocationProof } from '@/lib/types/location';

export type FlightLogFormat = 'kml' | 'geojson';

export interface Coordinate3D {
  lat: number;
  lng: number;
  alt?: number;
  timestamp?: string;
}

export interface BoundingBox {
  north: number;
  south: number;
  east: number;
  west: number;
}

export interface BoundaryPolygon {
  id: string;
  name?: string;
  outerRing: Coordinate3D[];
  innerRings: Coordinate3D[][];
  /** Closed ring in GeoJSON [lng, lat] order. */
  closedRingGeoJson: [number, number][];
  areaHectares: number;
  perimeterMeters: number;
  centroid: { lat: number; lng: number };
}

export interface FlightTrack {
  id: string;
  name?: string;
  waypoints: Coordinate3D[];
  totalDistanceMeters: number;
  minAltitudeMeters: number | null;
  maxAltitudeMeters: number | null;
  avgAltitudeMeters: number | null;
  durationSeconds: number | null;
}

export interface FlightWaypoint {
  id: string;
  name?: string;
  coordinate: Coordinate3D;
  description?: string;
}

export interface FlightLogValidationIssue {
  severity: 'warning' | 'error';
  code: string;
  message: string;
}

export interface FlightLogMetrics {
  totalAreaHectares: number;
  totalPerimeterMeters: number;
  totalFlightDistanceMeters: number;
  pointCount: number;
  polygonCount: number;
  trackCount: number;
  waypointCount: number;
  minAltitudeMeters: number | null;
  maxAltitudeMeters: number | null;
}

export interface ParsedFlightLog {
  format: FlightLogFormat;
  fileName?: string;
  documentName?: string;
  boundaries: BoundaryPolygon[];
  tracks: FlightTrack[];
  waypoints: FlightWaypoint[];
  /** Convex-hull perimeter derived from track/waypoints when no explicit polygon exists. */
  derivedBoundary: BoundaryPolygon | null;
  bbox: BoundingBox;
  regionGeohash: string;
  metrics: FlightLogMetrics;
  /** Deterministic 32-byte SHA-256 hex digest (Soroban BytesN<32> compatible). */
  perimeterCommitmentHash: string;
  warnings: FlightLogValidationIssue[];
}

export interface BoundaryComparisonResult {
  surveyedAreaHectares: number;
  expectedAreaHectares: number;
  areaDifferenceHectares: number;
  areaVariancePercent: number;
  intersectsExpected: boolean;
  status: 'within_tolerance' | 'variance_detected' | 'disjoint';
}

export type FlightLogErrorCode =
  | 'EMPTY_INPUT'
  | 'FILE_TOO_LARGE'
  | 'UNSUPPORTED_FORMAT'
  | 'MALFORMED_XML'
  | 'MALFORMED_JSON'
  | 'INVALID_GEOJSON'
  | 'INVALID_COORDINATES'
  | 'NO_GEOMETRY';

export class FlightLogParseError extends Error {
  readonly code: FlightLogErrorCode;
  readonly details?: string;

  constructor(code: FlightLogErrorCode, message: string, details?: string) {
    super(message);
    this.name = 'FlightLogParseError';
    this.code = code;
    this.details = details;
  }
}

export interface ParseFlightLogOptions {
  fileName?: string;
  format?: FlightLogFormat;
  maxBytes?: number;
}

export const DEFAULT_MAX_FLIGHT_LOG_BYTES = 10 * 1024 * 1024; // 10 MB

/**
 * Find the smallest longitude interval containing every point. The interval may
 * cross the antimeridian, in which case east is less than west.
 */
function computeLongitudeBounds(longitudes: number[]): {
  west: number;
  east: number;
  center: number;
} {
  const sorted = longitudes
    .map((lng) => {
      const normalized = normalizeLng(lng);
      return normalized < 0 ? normalized + 360 : normalized;
    })
    .sort((a, b) => a - b);

  if (sorted.length === 0) {
    return { west: 0, east: 0, center: 0 };
  }

  let largestGap = -1;
  let gapIndex = 0;
  for (let i = 0; i < sorted.length; i++) {
    const next = i === sorted.length - 1 ? sorted[0] + 360 : sorted[i + 1];
    const gap = next - sorted[i];
    if (gap > largestGap) {
      largestGap = gap;
      gapIndex = i;
    }
  }

  const westUnwrapped = sorted[(gapIndex + 1) % sorted.length];
  const eastUnwrapped = sorted[gapIndex];
  const span = Math.max(0, 360 - largestGap);
  const toLongitude = (value: number): number =>
    normalizeLng(value > 180 ? value - 360 : value);

  return {
    west: toLongitude(westUnwrapped),
    east: toLongitude(eastUnwrapped),
    center: toLongitude(westUnwrapped + span / 2),
  };
}

// ── Coordinate & Geometry Helpers ────────────────────────────────────────────

function validateCoordinate(
  lat: number,
  lng: number,
  alt?: number,
  timestamp?: string
): Coordinate3D {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    throw new FlightLogParseError(
      'INVALID_COORDINATES',
      'Coordinates must be finite numeric latitude and longitude values.'
    );
  }
  if (lat < -90 || lat > 90) {
    throw new FlightLogParseError(
      'INVALID_COORDINATES',
      `Latitude ${lat} is out of valid range [-90, 90].`
    );
  }
  if (lng < -180 || lng > 180) {
    throw new FlightLogParseError(
      'INVALID_COORDINATES',
      `Longitude ${lng} is out of valid range [-180, 180].`
    );
  }
  if (alt !== undefined && !Number.isFinite(alt)) {
    throw new FlightLogParseError(
      'INVALID_COORDINATES',
      'Altitude coordinate must be a finite number when provided.'
    );
  }

  const coord: Coordinate3D = { lat, lng };
  if (alt !== undefined) {
    coord.alt = alt;
  }
  if (timestamp !== undefined && timestamp.trim().length > 0) {
    coord.timestamp = timestamp.trim();
  }
  return coord;
}

function coordsEqual(a: Coordinate3D, b: Coordinate3D): boolean {
  return Math.abs(a.lat - b.lat) < 1e-11 && Math.abs(a.lng - b.lng) < 1e-11;
}

function normalizePolygonRing(
  rawPoints: Coordinate3D[],
  label: string,
  warnings: FlightLogValidationIssue[]
): Coordinate3D[] {
  if (rawPoints.length < 3) {
    throw new FlightLogParseError(
      'INVALID_COORDINATES',
      `${label} must contain at least 3 vertices (found ${rawPoints.length}).`
    );
  }

  const ring = [...rawPoints];
  if (!coordsEqual(ring[0], ring[ring.length - 1])) {
    ring.push({ ...ring[0] });
    warnings.push({
      severity: 'warning',
      code: 'UNCLOSED_RING_AUTO_CLOSED',
      message: `${label} was not explicitly closed; closed automatically by repeating the first vertex.`,
    });
  }

  const distinctCount = ring.length - 1;
  if (distinctCount < 3) {
    throw new FlightLogParseError(
      'INVALID_COORDINATES',
      `${label} must contain at least 3 distinct vertices.`
    );
  }

  return ring;
}

export function computeRingPerimeterMeters(ring: Coordinate3D[]): number {
  if (ring.length < 2) {
    return 0;
  }
  let total = 0;
  for (let i = 1; i < ring.length; i++) {
    total += getDistance(ring[i - 1].lat, ring[i - 1].lng, ring[i].lat, ring[i].lng);
  }
  if (!coordsEqual(ring[0], ring[ring.length - 1])) {
    total += getDistance(
      ring[ring.length - 1].lat,
      ring[ring.length - 1].lng,
      ring[0].lat,
      ring[0].lng
    );
  }
  return total;
}

export function computeTrackDistanceMeters(waypoints: Coordinate3D[]): number {
  if (waypoints.length < 2) {
    return 0;
  }
  let total = 0;
  for (let i = 1; i < waypoints.length; i++) {
    total += getDistance(
      waypoints[i - 1].lat,
      waypoints[i - 1].lng,
      waypoints[i].lat,
      waypoints[i].lng
    );
  }
  return total;
}

export function computeRingCentroid(ring: Coordinate3D[]): { lat: number; lng: number } {
  if (ring.length === 0) {
    return { lat: 0, lng: 0 };
  }
  const open =
    ring.length > 1 && coordsEqual(ring[0], ring[ring.length - 1]) ? ring.slice(0, -1) : ring;
  const baseLng = open[0].lng;
  let sumLat = 0;
  let sumLngOffset = 0;
  for (const pt of open) {
    sumLat += pt.lat;
    sumLngOffset += lngDelta(pt.lng, baseLng);
  }
  return {
    lat: sumLat / open.length,
    lng: normalizeLng(baseLng + sumLngOffset / open.length),
  };
}

function buildBoundaryPolygon(
  id: string,
  outerRaw: Coordinate3D[],
  innerRaws: Coordinate3D[][],
  warnings: FlightLogValidationIssue[],
  name?: string
): BoundaryPolygon {
  const outerRing = normalizePolygonRing(outerRaw, name ?? id, warnings);
  const innerRings = innerRaws.map((inner, idx) =>
    normalizePolygonRing(inner, `${name ?? id} inner hole #${idx + 1}`, warnings)
  );

  const outerOpenLatLng: [number, number][] = outerRing.slice(0, -1).map((pt) => [pt.lat, pt.lng]);
  let areaHectares = computePolygonAreaHectares(outerOpenLatLng);

  for (const hole of innerRings) {
    const holeLatLng: [number, number][] = hole.slice(0, -1).map((pt) => [pt.lat, pt.lng]);
    areaHectares = Math.max(0, areaHectares - computePolygonAreaHectares(holeLatLng));
  }

  return {
    id,
    name,
    outerRing,
    innerRings,
    closedRingGeoJson: buildClosedRing(outerOpenLatLng),
    areaHectares,
    perimeterMeters: computeRingPerimeterMeters(outerRing),
    centroid: computeRingCentroid(outerRing),
  };
}

function buildFlightTrack(id: string, waypoints: Coordinate3D[], name?: string): FlightTrack {
  if (waypoints.length < 2) {
    throw new FlightLogParseError(
      'INVALID_COORDINATES',
      `Flight track "${name ?? id}" must contain at least 2 coordinates.`
    );
  }

  const altitudes = waypoints.map((pt) => pt.alt).filter((alt): alt is number => alt !== undefined);

  const minAltitudeMeters = altitudes.length > 0 ? Math.min(...altitudes) : null;
  const maxAltitudeMeters = altitudes.length > 0 ? Math.max(...altitudes) : null;
  const avgAltitudeMeters =
    altitudes.length > 0 ? altitudes.reduce((sum, v) => sum + v, 0) / altitudes.length : null;

  const timestamps = waypoints
    .map((pt) => (pt.timestamp ? Date.parse(pt.timestamp) : Number.NaN))
    .filter((ms) => Number.isFinite(ms));

  const durationSeconds =
    timestamps.length >= 2
      ? Math.max(0, (Math.max(...timestamps) - Math.min(...timestamps)) / 1000)
      : null;

  return {
    id,
    name,
    waypoints,
    totalDistanceMeters: computeTrackDistanceMeters(waypoints),
    minAltitudeMeters,
    maxAltitudeMeters,
    avgAltitudeMeters,
    durationSeconds,
  };
}

/**
 * Derive a convex-hull boundary polygon from a set of coordinates (e.g. a drone
 * survey track) when the flight log contains no explicit polygon geometry.
 */
export function deriveBoundaryFromPoints(
  points: Coordinate3D[],
  name = 'Derived Survey Perimeter'
): BoundaryPolygon | null {
  if (points.length < 3) {
    return null;
  }

  // Deduplicate and unwrap longitudes relative to first point for date-line safety.
  const baseLng = points[0].lng;
  const unwrapped = points.map((pt) => ({
    x: baseLng + lngDelta(pt.lng, baseLng),
    y: pt.lat,
    orig: pt,
  }));

  const sorted = [...unwrapped].sort((a, b) => (a.x !== b.x ? a.x - b.x : a.y - b.y));
  const unique: typeof sorted = [];
  for (const pt of sorted) {
    const prev = unique[unique.length - 1];
    if (!prev || Math.abs(pt.x - prev.x) > 1e-11 || Math.abs(pt.y - prev.y) > 1e-11) {
      unique.push(pt);
    }
  }

  if (unique.length < 3) {
    return null;
  }

  const cross = (
    o: (typeof unique)[number],
    a: (typeof unique)[number],
    b: (typeof unique)[number]
  ): number => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);

  const lower: typeof unique = [];
  for (const p of unique) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) {
      lower.pop();
    }
    lower.push(p);
  }

  const upper: typeof unique = [];
  for (let i = unique.length - 1; i >= 0; i--) {
    const p = unique[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) {
      upper.pop();
    }
    upper.push(p);
  }

  const hull = [...lower.slice(0, -1), ...upper.slice(0, -1)];
  if (hull.length < 3) {
    return null;
  }

  const outerCoords = hull.map((h) => h.orig);
  const warnings: FlightLogValidationIssue[] = [];
  const boundary = buildBoundaryPolygon('derived-boundary', outerCoords, [], warnings, name);
  if (boundary.areaHectares <= 0) {
    return null;
  }
  return boundary;
}

/**
 * Deterministic 32-byte SHA-256 hex digest over scaled integer coordinates (1e6),
 * directly compatible with Soroban `BytesN<32>` commitments.
 */
export function computePerimeterCommitmentHash(
  boundaries: BoundaryPolygon[],
  tracks: FlightTrack[],
  waypoints: FlightWaypoint[]
): string {
  const scale = (v: number): number => Math.round(v * 1_000_000);
  const payload = {
    v: 1,
    boundaries: boundaries.map((b) => b.outerRing.map((c) => [scale(c.lat), scale(c.lng)])),
    tracks: tracks.map((t) => t.waypoints.map((c) => [scale(c.lat), scale(c.lng)])),
    waypoints: waypoints.map((w) => [scale(w.coordinate.lat), scale(w.coordinate.lng)]),
  };
  const bytes = new TextEncoder().encode(JSON.stringify(payload));
  return bytesToHex(sha256(bytes));
}

/**
 * Compare a surveyed boundary polygon against an expected plot polygon ([lat, lng][]).
 */
export function compareBoundaryWithExpected(
  surveyed: BoundaryPolygon,
  expectedRingLatLng: [number, number][],
  tolerancePercent = 15
): BoundaryComparisonResult {
  const expectedOpen =
    expectedRingLatLng.length > 1 &&
    Math.abs(expectedRingLatLng[0][0] - expectedRingLatLng[expectedRingLatLng.length - 1][0]) <
      1e-11 &&
    Math.abs(expectedRingLatLng[0][1] - expectedRingLatLng[expectedRingLatLng.length - 1][1]) <
      1e-11
      ? expectedRingLatLng.slice(0, -1)
      : expectedRingLatLng;

  const expectedAreaHectares = computePolygonAreaHectares(expectedOpen);
  const surveyedAreaHectares = surveyed.areaHectares;
  const areaDifferenceHectares = Math.abs(surveyedAreaHectares - expectedAreaHectares);
  const areaVariancePercent =
    expectedAreaHectares > 0 ? (areaDifferenceHectares / expectedAreaHectares) * 100 : 0;

  const surveyedOpen = surveyed.outerRing
    .slice(0, -1)
    .map((pt): [number, number] => [pt.lat, pt.lng]);

  const intersectsExpected =
    expectedOpen.length >= 3 && polygonIntersectsPolygon(surveyedOpen, expectedOpen);

  let status: BoundaryComparisonResult['status'] = 'within_tolerance';
  if (!intersectsExpected) {
    status = 'disjoint';
  } else if (areaVariancePercent > tolerancePercent) {
    status = 'variance_detected';
  }

  return {
    surveyedAreaHectares,
    expectedAreaHectares,
    areaDifferenceHectares,
    areaVariancePercent,
    intersectsExpected,
    status,
  };
}

// ── KML Parser (Pure TypeScript, SSR/Node & Browser Safe) ────────────────────

function decodeXmlEntities(text: string): string {
  return text
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&apos;', "'")
    .replaceAll('&amp;', '&')
    .trim();
}

function stripXmlNoise(xml: string): string {
  // Check for unclosed comments first
  const commentOpenIdx = xml.indexOf('<!--');
  if (commentOpenIdx !== -1 && !xml.includes('-->', commentOpenIdx + 4)) {
    throw new FlightLogParseError('MALFORMED_XML', 'Unclosed XML comment in KML file.');
  }
  return xml
    .replace(/^\uFEFF/, '')
    .replace(/<\?xml[\s\S]*?\?>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '');
}

interface XmlTagMatch {
  tagName: string;
  isClosing: boolean;
  isSelfClosing: boolean;
}

function validateXmlStructure(xml: string): void {
  const tagRegex = /<\/?([A-Za-z_][\w:.-]*)(?:\s[^<>]*?)?\s*(\/?)>/g;
  const stack: string[] = [];
  let match: RegExpExecArray | null;
  let sawKmlRoot = false;

  // Check for stray '<' outside CDATA that doesn't form a valid tag
  const withoutCdata = xml.replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, '');
  let tagIndex = 0;
  while (tagIndex < withoutCdata.length) {
    const open = withoutCdata.indexOf('<', tagIndex);
    if (open === -1) break;
    const close = withoutCdata.indexOf('>', open + 1);
    if (close === -1) {
      throw new FlightLogParseError('MALFORMED_XML', 'Unclosed XML tag "<" detected in KML.');
    }
    const nextOpen = withoutCdata.indexOf('<', open + 1);
    if (nextOpen !== -1 && nextOpen < close) {
      throw new FlightLogParseError('MALFORMED_XML', 'Malformed nested "<" inside XML tag.');
    }
    tagIndex = close + 1;
  }

  while ((match = tagRegex.exec(withoutCdata)) !== null) {
    const full = match[0];
    const parsed: XmlTagMatch = {
      tagName: match[1],
      isClosing: full.startsWith('</'),
      isSelfClosing: match[2] === '/',
    };

    const localName = parsed.tagName.includes(':')
      ? parsed.tagName.split(':').slice(1).join(':')
      : parsed.tagName;

    if (localName.toLowerCase() === 'kml') {
      sawKmlRoot = true;
    }

    if (parsed.isSelfClosing) {
      continue;
    }

    if (parsed.isClosing) {
      const top = stack.pop();
      if (!top || top !== parsed.tagName) {
        throw new FlightLogParseError(
          'MALFORMED_XML',
          `Mismatched closing tag </${parsed.tagName}>${top ? ` (expected </${top}>)` : ''}.`
        );
      }
    } else {
      stack.push(parsed.tagName);
    }
  }

  if (!sawKmlRoot) {
    throw new FlightLogParseError('MALFORMED_XML', 'Missing <kml> root element.');
  }
  if (stack.length > 0) {
    throw new FlightLogParseError(
      'MALFORMED_XML',
      `Unclosed XML tag <${stack[stack.length - 1]}> in KML file.`
    );
  }
}

function extractAllTagBodies(xml: string, localTagName: string): string[] {
  const escaped = localTagName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const regex = new RegExp(
    `<(?:[A-Za-z_][\\w.-]*:)?${escaped}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/(?:[A-Za-z_][\\w.-]*:)?${escaped}>`,
    'gi'
  );
  const results: string[] = [];
  let match: RegExpExecArray | null;
  while ((match = regex.exec(xml)) !== null) {
    results.push(match[1]);
  }
  return results;
}

function extractFirstTagText(xml: string, localTagName: string): string | undefined {
  const bodies = extractAllTagBodies(xml, localTagName);
  if (bodies.length === 0) {
    return undefined;
  }
  const decoded = decodeXmlEntities(bodies[0]);
  return decoded.length > 0 ? decoded : undefined;
}

function parseKmlCoordinatesText(raw: string): Coordinate3D[] {
  const cleaned = decodeXmlEntities(raw).trim();
  if (!cleaned) {
    return [];
  }

  const tokens = cleaned.split(/\s+/).filter(Boolean);
  const coords: Coordinate3D[] = [];

  for (const token of tokens) {
    const parts = token.split(',');
    if (parts.length < 2 || parts.length > 3) {
      throw new FlightLogParseError(
        'INVALID_COORDINATES',
        `Malformed KML coordinate tuple "${token}". Expected "lng,lat" or "lng,lat,alt".`
      );
    }
    const lng = Number(parts[0]);
    const lat = Number(parts[1]);
    const alt = parts[2] !== undefined && parts[2] !== '' ? Number(parts[2]) : undefined;
    coords.push(validateCoordinate(lat, lng, alt));
  }

  return coords;
}

function parseGxCoordText(raw: string, timestamp?: string): Coordinate3D {
  const parts = decodeXmlEntities(raw).trim().split(/\s+/).filter(Boolean);
  if (parts.length < 2 || parts.length > 3) {
    throw new FlightLogParseError(
      'INVALID_COORDINATES',
      `Malformed <gx:coord> tuple "${raw}". Expected "lng lat [alt]".`
    );
  }
  const lng = Number(parts[0]);
  const lat = Number(parts[1]);
  const alt = parts[2] !== undefined ? Number(parts[2]) : undefined;
  return validateCoordinate(lat, lng, alt, timestamp);
}

interface ExtractedGeometries {
  boundaries: BoundaryPolygon[];
  tracks: FlightTrack[];
  waypoints: FlightWaypoint[];
}

function extractGeometriesFromKmlBlock(
  blockXml: string,
  placemarkName: string | undefined,
  placemarkDescription: string | undefined,
  counters: { polygon: number; track: number; waypoint: number },
  warnings: FlightLogValidationIssue[]
): ExtractedGeometries {
  const boundaries: BoundaryPolygon[] = [];
  const tracks: FlightTrack[] = [];
  const waypoints: FlightWaypoint[] = [];

  // 1. Polygons
  const polygonBlocks = extractAllTagBodies(blockXml, 'Polygon');
  for (const polyXml of polygonBlocks) {
    const outerBodies = extractAllTagBodies(polyXml, 'outerBoundaryIs');
    if (outerBodies.length === 0) {
      throw new FlightLogParseError(
        'INVALID_COORDINATES',
        'KML <Polygon> is missing <outerBoundaryIs>.'
      );
    }
    const outerCoordRaw = extractFirstTagText(outerBodies[0], 'coordinates');
    if (!outerCoordRaw) {
      throw new FlightLogParseError(
        'INVALID_COORDINATES',
        'KML <Polygon> outer boundary is missing <coordinates>.'
      );
    }
    const outerCoords = parseKmlCoordinatesText(outerCoordRaw);

    const innerBodies = extractAllTagBodies(polyXml, 'innerBoundaryIs');
    const innerRings: Coordinate3D[][] = [];
    for (const innerBody of innerBodies) {
      const innerCoordRaw = extractFirstTagText(innerBody, 'coordinates');
      if (innerCoordRaw) {
        innerRings.push(parseKmlCoordinatesText(innerCoordRaw));
      }
    }

    counters.polygon += 1;
    const id = `polygon-${counters.polygon}`;
    boundaries.push(
      buildBoundaryPolygon(id, outerCoords, innerRings, warnings, placemarkName ?? id)
    );
  }

  // 2. LineStrings (drone flight paths)
  const lineBlocks = extractAllTagBodies(blockXml, 'LineString');
  for (const lineXml of lineBlocks) {
    const coordRaw = extractFirstTagText(lineXml, 'coordinates');
    if (!coordRaw) {
      throw new FlightLogParseError(
        'INVALID_COORDINATES',
        'KML <LineString> is missing <coordinates>.'
      );
    }
    const coords = parseKmlCoordinatesText(coordRaw);
    counters.track += 1;
    const id = `track-${counters.track}`;
    tracks.push(buildFlightTrack(id, coords, placemarkName ?? id));
  }

  // 3. Google Earth <gx:Track> (timestamped telemetry)
  const gxTracks = extractAllTagBodies(blockXml, 'Track');
  for (const trackXml of gxTracks) {
    const whens = extractAllTagBodies(trackXml, 'when').map((w) => decodeXmlEntities(w));
    const gxCoords = extractAllTagBodies(trackXml, 'coord');
    const coords = gxCoords.map((c, idx) => parseGxCoordText(c, whens[idx]));
    if (coords.length > 0) {
      counters.track += 1;
      const id = `track-${counters.track}`;
      tracks.push(buildFlightTrack(id, coords, placemarkName ?? id));
    }
  }

  // 4. Points (waypoints / takeoff / landing)
  const pointBlocks = extractAllTagBodies(blockXml, 'Point');
  for (const pointXml of pointBlocks) {
    const coordRaw = extractFirstTagText(pointXml, 'coordinates');
    if (!coordRaw) {
      throw new FlightLogParseError('INVALID_COORDINATES', 'KML <Point> is missing <coordinates>.');
    }
    const parsed = parseKmlCoordinatesText(coordRaw);
    if (parsed.length === 0) {
      throw new FlightLogParseError('INVALID_COORDINATES', 'KML <Point> contains no coordinates.');
    }
    counters.waypoint += 1;
    waypoints.push({
      id: `waypoint-${counters.waypoint}`,
      name: placemarkName,
      coordinate: parsed[0],
      description: placemarkDescription,
    });
  }

  return { boundaries, tracks, waypoints };
}

function parseKml(
  rawXml: string,
  fileName?: string
): Omit<
  ParsedFlightLog,
  'derivedBoundary' | 'bbox' | 'regionGeohash' | 'metrics' | 'perimeterCommitmentHash'
> {
  const cleaned = stripXmlNoise(rawXml);
  validateXmlStructure(cleaned);

  const warnings: FlightLogValidationIssue[] = [];
  const docBlocks = extractAllTagBodies(cleaned, 'Document');
  const documentName =
    docBlocks.length > 0
      ? extractFirstTagText(docBlocks[0], 'name')
      : extractFirstTagText(cleaned, 'name');

  const placemarkBlocks = extractAllTagBodies(cleaned, 'Placemark');
  const counters = { polygon: 0, track: 0, waypoint: 0 };
  const boundaries: BoundaryPolygon[] = [];
  const tracks: FlightTrack[] = [];
  const waypoints: FlightWaypoint[] = [];

  if (placemarkBlocks.length > 0) {
    for (const pm of placemarkBlocks) {
      // Remove nested <Polygon>/<Point>/<LineString> names if needed by reading direct-ish first name
      const pmWithoutGeom = pm
        .replace(/<(?:[A-Za-z_][\w.-]*:)?Polygon[\s\S]*?<\/(?:[A-Za-z_][\w.-]*:)?Polygon>/gi, '')
        .replace(
          /<(?:[A-Za-z_][\w.-]*:)?LineString[\s\S]*?<\/(?:[A-Za-z_][\w.-]*:)?LineString>/gi,
          ''
        )
        .replace(/<(?:[A-Za-z_][\w.-]*:)?Point[\s\S]*?<\/(?:[A-Za-z_][\w.-]*:)?Point>/gi, '');

      const name = extractFirstTagText(pmWithoutGeom, 'name');
      const description = extractFirstTagText(pmWithoutGeom, 'description');

      const extracted = extractGeometriesFromKmlBlock(pm, name, description, counters, warnings);
      boundaries.push(...extracted.boundaries);
      tracks.push(...extracted.tracks);
      waypoints.push(...extracted.waypoints);
    }
  } else {
    const extracted = extractGeometriesFromKmlBlock(
      cleaned,
      documentName,
      undefined,
      counters,
      warnings
    );
    boundaries.push(...extracted.boundaries);
    tracks.push(...extracted.tracks);
    waypoints.push(...extracted.waypoints);
  }

  return {
    format: 'kml',
    fileName,
    documentName,
    boundaries,
    tracks,
    waypoints,
    warnings,
  };
}

// ── GeoJSON Parser ───────────────────────────────────────────────────────────

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseGeoJsonPosition(pos: unknown, timestamp?: string): Coordinate3D {
  if (!Array.isArray(pos) || pos.length < 2) {
    throw new FlightLogParseError(
      'INVALID_COORDINATES',
      'GeoJSON position must be an array of [longitude, latitude, (optional altitude)].'
    );
  }
  const lng = Number(pos[0]);
  const lat = Number(pos[1]);
  const alt = pos[2] !== undefined ? Number(pos[2]) : undefined;
  if (typeof pos[0] !== 'number' || typeof pos[1] !== 'number') {
    throw new FlightLogParseError(
      'INVALID_COORDINATES',
      'GeoJSON position coordinates must be numeric [longitude, latitude].'
    );
  }
  if (pos[2] !== undefined && typeof pos[2] !== 'number') {
    throw new FlightLogParseError(
      'INVALID_COORDINATES',
      'GeoJSON altitude coordinate must be numeric when provided.'
    );
  }
  return validateCoordinate(lat, lng, alt, timestamp);
}

function extractGeoJsonGeometry(
  geometry: unknown,
  properties: Record<string, unknown> | null,
  counters: { polygon: number; track: number; waypoint: number },
  warnings: FlightLogValidationIssue[],
  boundaries: BoundaryPolygon[],
  tracks: FlightTrack[],
  waypoints: FlightWaypoint[]
): void {
  if (!isRecord(geometry) || typeof geometry.type !== 'string') {
    throw new FlightLogParseError(
      'INVALID_GEOJSON',
      'GeoJSON geometry must be an object with a valid "type" field.'
    );
  }

  const featureName =
    typeof properties?.name === 'string'
      ? properties.name
      : typeof properties?.title === 'string'
        ? properties.title
        : typeof properties?.plotName === 'string'
          ? properties.plotName
          : undefined;
  const featureDesc =
    typeof properties?.description === 'string' ? properties.description : undefined;

  const coordTimes = Array.isArray(properties?.coordTimes)
    ? properties.coordTimes
    : Array.isArray(properties?.timestamps)
      ? properties.timestamps
      : null;

  const timeAt = (idx: number): string | undefined => {
    const val = coordTimes?.[idx];
    return typeof val === 'string' ? val : undefined;
  };

  switch (geometry.type) {
    case 'Point': {
      const coord = parseGeoJsonPosition(geometry.coordinates, timeAt(0));
      counters.waypoint += 1;
      waypoints.push({
        id: `waypoint-${counters.waypoint}`,
        name: featureName,
        coordinate: coord,
        description: featureDesc,
      });
      break;
    }

    case 'MultiPoint': {
      if (!Array.isArray(geometry.coordinates)) {
        throw new FlightLogParseError(
          'INVALID_GEOJSON',
          'MultiPoint coordinates must be an array.'
        );
      }
      geometry.coordinates.forEach((pos, idx) => {
        counters.waypoint += 1;
        waypoints.push({
          id: `waypoint-${counters.waypoint}`,
          name: featureName ? `${featureName} #${idx + 1}` : undefined,
          coordinate: parseGeoJsonPosition(pos, timeAt(idx)),
          description: featureDesc,
        });
      });
      break;
    }

    case 'LineString': {
      if (!Array.isArray(geometry.coordinates)) {
        throw new FlightLogParseError(
          'INVALID_GEOJSON',
          'LineString coordinates must be an array.'
        );
      }
      const pts = geometry.coordinates.map((pos, idx) => parseGeoJsonPosition(pos, timeAt(idx)));
      counters.track += 1;
      const id = `track-${counters.track}`;
      tracks.push(buildFlightTrack(id, pts, featureName ?? id));
      break;
    }

    case 'MultiLineString': {
      if (!Array.isArray(geometry.coordinates)) {
        throw new FlightLogParseError(
          'INVALID_GEOJSON',
          'MultiLineString coordinates must be an array.'
        );
      }
      geometry.coordinates.forEach((line, lineIdx) => {
        if (!Array.isArray(line)) {
          throw new FlightLogParseError(
            'INVALID_GEOJSON',
            'MultiLineString line entry must be an array of positions.'
          );
        }
        const pts = line.map((pos, idx) => parseGeoJsonPosition(pos, timeAt(idx)));
        counters.track += 1;
        const id = `track-${counters.track}`;
        tracks.push(buildFlightTrack(id, pts, featureName ? `${featureName} #${lineIdx + 1}` : id));
      });
      break;
    }

    case 'Polygon': {
      if (!Array.isArray(geometry.coordinates) || geometry.coordinates.length === 0) {
        throw new FlightLogParseError(
          'INVALID_GEOJSON',
          'GeoJSON Polygon must contain at least one linear ring.'
        );
      }
      const rings = geometry.coordinates.map((ring) => {
        if (!Array.isArray(ring)) {
          throw new FlightLogParseError(
            'INVALID_GEOJSON',
            'GeoJSON Polygon ring must be an array of positions.'
          );
        }
        return ring.map((pos) => parseGeoJsonPosition(pos));
      });
      counters.polygon += 1;
      const id = `polygon-${counters.polygon}`;
      boundaries.push(
        buildBoundaryPolygon(id, rings[0], rings.slice(1), warnings, featureName ?? id)
      );
      break;
    }

    case 'MultiPolygon': {
      if (!Array.isArray(geometry.coordinates) || geometry.coordinates.length === 0) {
        throw new FlightLogParseError(
          'INVALID_GEOJSON',
          'GeoJSON MultiPolygon must contain at least one polygon.'
        );
      }
      geometry.coordinates.forEach((poly, polyIdx) => {
        if (!Array.isArray(poly) || poly.length === 0) {
          throw new FlightLogParseError(
            'INVALID_GEOJSON',
            'GeoJSON MultiPolygon entry must be an array of rings.'
          );
        }
        const rings = poly.map((ring) => {
          if (!Array.isArray(ring)) {
            throw new FlightLogParseError(
              'INVALID_GEOJSON',
              'GeoJSON MultiPolygon ring must be an array of positions.'
            );
          }
          return ring.map((pos) => parseGeoJsonPosition(pos));
        });
        counters.polygon += 1;
        const id = `polygon-${counters.polygon}`;
        boundaries.push(
          buildBoundaryPolygon(
            id,
            rings[0],
            rings.slice(1),
            warnings,
            featureName ? `${featureName} #${polyIdx + 1}` : id
          )
        );
      });
      break;
    }

    case 'GeometryCollection': {
      if (!Array.isArray(geometry.geometries)) {
        throw new FlightLogParseError(
          'INVALID_GEOJSON',
          'GeoJSON GeometryCollection must contain a "geometries" array.'
        );
      }
      for (const child of geometry.geometries) {
        extractGeoJsonGeometry(
          child,
          properties,
          counters,
          warnings,
          boundaries,
          tracks,
          waypoints
        );
      }
      break;
    }

    default:
      throw new FlightLogParseError(
        'INVALID_GEOJSON',
        `Unsupported GeoJSON geometry type "${geometry.type}".`
      );
  }
}

function parseGeoJson(
  rawJson: string,
  fileName?: string
): Omit<
  ParsedFlightLog,
  'derivedBoundary' | 'bbox' | 'regionGeohash' | 'metrics' | 'perimeterCommitmentHash'
> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson.replace(/^\uFEFF/, ''));
  } catch (err: unknown) {
    const detail = err instanceof Error ? err.message : undefined;
    throw new FlightLogParseError('MALFORMED_JSON', 'Invalid JSON syntax in GeoJSON file.', detail);
  }

  if (!isRecord(parsed) || typeof parsed.type !== 'string') {
    throw new FlightLogParseError(
      'INVALID_GEOJSON',
      'GeoJSON root must be an object with a valid "type" property.'
    );
  }

  const warnings: FlightLogValidationIssue[] = [];
  const counters = { polygon: 0, track: 0, waypoint: 0 };
  const boundaries: BoundaryPolygon[] = [];
  const tracks: FlightTrack[] = [];
  const waypoints: FlightWaypoint[] = [];

  const documentName =
    typeof parsed.name === 'string'
      ? parsed.name
      : isRecord(parsed.properties) && typeof parsed.properties.name === 'string'
        ? parsed.properties.name
        : undefined;

  if (parsed.type === 'FeatureCollection') {
    if (!Array.isArray(parsed.features)) {
      throw new FlightLogParseError(
        'INVALID_GEOJSON',
        'GeoJSON FeatureCollection must contain a "features" array.'
      );
    }
    for (let i = 0; i < parsed.features.length; i++) {
      const feature = parsed.features[i];
      if (!isRecord(feature) || feature.type !== 'Feature') {
        throw new FlightLogParseError(
          'INVALID_GEOJSON',
          `FeatureCollection item at index ${i} is not a valid GeoJSON Feature.`
        );
      }
      if (feature.geometry === null) {
        warnings.push({
          severity: 'warning',
          code: 'NULL_FEATURE_GEOMETRY',
          message: `Feature at index ${i} has null geometry and was skipped.`,
        });
        continue;
      }
      extractGeoJsonGeometry(
        feature.geometry,
        isRecord(feature.properties) ? feature.properties : null,
        counters,
        warnings,
        boundaries,
        tracks,
        waypoints
      );
    }
  } else if (parsed.type === 'Feature') {
    if (parsed.geometry === null) {
      throw new FlightLogParseError(
        'NO_GEOMETRY',
        'GeoJSON Feature has null geometry; no boundary or flight track could be extracted.'
      );
    }
    extractGeoJsonGeometry(
      parsed.geometry,
      isRecord(parsed.properties) ? parsed.properties : null,
      counters,
      warnings,
      boundaries,
      tracks,
      waypoints
    );
  } else {
    extractGeoJsonGeometry(parsed, null, counters, warnings, boundaries, tracks, waypoints);
  }

  return {
    format: 'geojson',
    fileName,
    documentName,
    boundaries,
    tracks,
    waypoints,
    warnings,
  };
}

// ── Format Detection & Public API ────────────────────────────────────────────

export function detectFlightLogFormat(content: string, fileName?: string): FlightLogFormat {
  const lowerName = fileName?.trim().toLowerCase();
  if (lowerName?.endsWith('.kml')) {
    return 'kml';
  }
  if (lowerName?.endsWith('.geojson') || lowerName?.endsWith('.json')) {
    return 'geojson';
  }

  const trimmed = content.replace(/^\uFEFF/, '').trimStart();
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    return 'geojson';
  }
  if (trimmed.startsWith('<')) {
    return 'kml';
  }

  throw new FlightLogParseError(
    'UNSUPPORTED_FORMAT',
    'Unsupported flight log format. Please upload a .kml, .geojson, or .json file.'
  );
}

export function parseFlightLog(
  content: string,
  options: ParseFlightLogOptions = {}
): ParsedFlightLog {
  const { fileName, maxBytes = DEFAULT_MAX_FLIGHT_LOG_BYTES } = options;

  if (!content || content.trim().length === 0) {
    throw new FlightLogParseError(
      'EMPTY_INPUT',
      'Flight log file is empty. Please provide a valid KML or GeoJSON file.'
    );
  }

  const byteLength = new TextEncoder().encode(content).byteLength;
  if (byteLength > maxBytes) {
    throw new FlightLogParseError(
      'FILE_TOO_LARGE',
      `Flight log exceeds maximum allowed size of ${(maxBytes / (1024 * 1024)).toFixed(1)} MB.`
    );
  }

  const format = options.format ?? detectFlightLogFormat(content, fileName);

  const rawResult =
    format === 'kml' ? parseKml(content, fileName) : parseGeoJson(content, fileName);

  const { boundaries, tracks, waypoints, warnings, documentName } = rawResult;

  if (boundaries.length === 0 && tracks.length === 0 && waypoints.length === 0) {
    throw new FlightLogParseError(
      'NO_GEOMETRY',
      'No boundary polygons, flight tracks, or waypoints were found in the uploaded flight log.'
    );
  }

  const allCoords: Coordinate3D[] = [
    ...boundaries.flatMap((b) => [...b.outerRing, ...b.innerRings.flat()]),
    ...tracks.flatMap((t) => t.waypoints),
    ...waypoints.map((w) => w.coordinate),
  ];

  const derivedBoundary =
    boundaries.length === 0
      ? deriveBoundaryFromPoints(
          [...tracks.flatMap((t) => t.waypoints), ...waypoints.map((w) => w.coordinate)],
          documentName ? `${documentName} (Derived Perimeter)` : 'Derived Survey Perimeter'
        )
      : null;

  if (boundaries.length === 0 && derivedBoundary) {
    warnings.push({
      severity: 'warning',
      code: 'DERIVED_BOUNDARY_FROM_TRACK',
      message:
        'No explicit polygon boundary was found; derived a convex-hull perimeter from the drone flight track.',
    });
  }

  const lats = allCoords.map((c) => c.lat);
  const longitudeBounds = computeLongitudeBounds(allCoords.map((c) => c.lng));
  const bbox: BoundingBox = {
    north: Math.max(...lats),
    south: Math.min(...lats),
    east: longitudeBounds.east,
    west: longitudeBounds.west,
  };

  const primaryBoundary = boundaries[0] ?? derivedBoundary;
  const center = primaryBoundary
    ? primaryBoundary.centroid
    : {
        lat: (bbox.north + bbox.south) / 2,
        lng: longitudeBounds.center,
      };
  const regionGeohash = encodeGeohash(center.lat, center.lng, 5);

  const altitudes = allCoords.map((c) => c.alt).filter((alt): alt is number => alt !== undefined);

  const totalAreaHectares = boundaries.reduce((sum, b) => sum + b.areaHectares, 0);
  const totalPerimeterMeters = boundaries.reduce((sum, b) => sum + b.perimeterMeters, 0);
  const totalFlightDistanceMeters = tracks.reduce((sum, t) => sum + t.totalDistanceMeters, 0);

  const metrics: FlightLogMetrics = {
    totalAreaHectares:
      boundaries.length > 0 ? totalAreaHectares : (derivedBoundary?.areaHectares ?? 0),
    totalPerimeterMeters:
      boundaries.length > 0 ? totalPerimeterMeters : (derivedBoundary?.perimeterMeters ?? 0),
    totalFlightDistanceMeters,
    pointCount: allCoords.length,
    polygonCount: boundaries.length,
    trackCount: tracks.length,
    waypointCount: waypoints.length,
    minAltitudeMeters: altitudes.length > 0 ? Math.min(...altitudes) : null,
    maxAltitudeMeters: altitudes.length > 0 ? Math.max(...altitudes) : null,
  };

  const commitmentBoundaries =
    boundaries.length > 0 ? boundaries : derivedBoundary ? [derivedBoundary] : [];
  const perimeterCommitmentHash = computePerimeterCommitmentHash(
    commitmentBoundaries,
    tracks,
    waypoints
  );

  return {
    format,
    fileName,
    documentName,
    boundaries,
    tracks,
    waypoints,
    derivedBoundary,
    bbox,
    regionGeohash,
    metrics,
    perimeterCommitmentHash,
    warnings,
  };
}

/**
 * Convert a parsed flight log's deterministic perimeter commitment into a
 * Soroban location-proof payload compatible with `submitLocationProofToContract`.
 */
export function buildBoundaryLocationProof(
  parsed: ParsedFlightLog,
  nonce: number,
  inRegion = true
): LocationProof {
  if (!Number.isInteger(nonce) || nonce < 0) {
    throw new FlightLogParseError(
      'INVALID_COORDINATES',
      'Location proof nonce must be a non-negative integer.'
    );
  }

  return {
    commitment: parsed.perimeterCommitmentHash,
    inRegion,
    nonce,
    generatedAt: Date.now(),
  };
}
