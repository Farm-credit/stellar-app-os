import { describe, expect, it } from 'vitest';
import {
  FlightLogParseError,
  buildBoundaryLocationProof,
  compareBoundaryWithExpected,
  computePerimeterCommitmentHash,
  deriveBoundaryFromPoints,
  detectFlightLogFormat,
  parseFlightLog,
} from './flightLogParser';

const SAMPLE_KML_POLYGON_AND_TRACK = `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2" xmlns:gx="http://www.google.com/kml/ext/2.2">
  <Document>
    <name>Jigawa Plot 04 Drone Survey</name>
    <Placemark>
      <name>Plot Perimeter</name>
      <Polygon>
        <outerBoundaryIs>
          <LinearRing>
            <coordinates>
              9.349000,12.154000,340
              9.350000,12.154000,341
              9.350000,12.155000,342
              9.349000,12.155000,340
              9.349000,12.154000,340
            </coordinates>
          </LinearRing>
        </outerBoundaryIs>
      </Polygon>
    </Placemark>
    <Placemark>
      <name>Survey Flight Path</name>
      <gx:Track>
        <when>2026-11-10T08:00:00Z</when>
        <gx:coord>9.3491 12.1541 420</gx:coord>
        <when>2026-11-10T08:01:00Z</when>
        <gx:coord>9.3499 12.1541 425</gx:coord>
        <when>2026-11-10T08:02:00Z</when>
        <gx:coord>9.3499 12.1549 430</gx:coord>
      </gx:Track>
    </Placemark>
    <Placemark>
      <name>Takeoff Home</name>
      <description><![CDATA[Launch pad & calibration point]]></description>
      <Point>
        <coordinates>9.349100,12.154100,340</coordinates>
      </Point>
    </Placemark>
  </Document>
</kml>`;

const SAMPLE_GEOJSON = JSON.stringify({
  type: 'FeatureCollection',
  name: 'Amazon Buffer Block B',
  features: [
    {
      type: 'Feature',
      properties: { name: 'Reforestation Boundary' },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [-62.216, -3.466, 120],
            [-62.215, -3.466, 121],
            [-62.215, -3.465, 122],
            [-62.216, -3.465, 120],
            [-62.216, -3.466, 120],
          ],
        ],
      },
    },
    {
      type: 'Feature',
      properties: {
        name: 'Drone Grid Pass',
        coordTimes: ['2026-11-12T10:00:00Z', '2026-11-12T10:02:30Z'],
      },
      geometry: {
        type: 'LineString',
        coordinates: [
          [-62.216, -3.466, 180],
          [-62.215, -3.465, 195],
        ],
      },
    },
    {
      type: 'Feature',
      properties: { name: 'Calibration Beacon', description: 'RTK base station' },
      geometry: {
        type: 'Point',
        coordinates: [-62.2155, -3.4655, 120],
      },
    },
  ],
});

describe('flightLogParser', () => {
  describe('format detection', () => {
    it('detects format from filename extension or content sniffing', () => {
      expect(detectFlightLogFormat('<kml></kml>', 'survey.KML')).toBe('kml');
      expect(detectFlightLogFormat('{}', 'plot.geojson')).toBe('geojson');
      expect(detectFlightLogFormat('{}', 'plot.json')).toBe('geojson');
      expect(detectFlightLogFormat('  \uFEFF<?xml version="1.0"?><kml/>')).toBe('kml');
      expect(detectFlightLogFormat('  {"type":"Point","coordinates":[0,0]}')).toBe('geojson');
    });

    it('throws UNSUPPORTED_FORMAT when content is neither XML nor JSON', () => {
      expect(() => detectFlightLogFormat('plain text log', 'flight.txt')).toThrowError(
        FlightLogParseError
      );
      try {
        detectFlightLogFormat('plain text log', 'flight.txt');
      } catch (err) {
        expect((err as FlightLogParseError).code).toBe('UNSUPPORTED_FORMAT');
      }
    });
  });

  describe('KML parsing', () => {
    it('parses polygons, gx:Track telemetry, and waypoints with accurate metrics', () => {
      const parsed = parseFlightLog(SAMPLE_KML_POLYGON_AND_TRACK, {
        fileName: 'jigawa-survey.kml',
      });

      expect(parsed.format).toBe('kml');
      expect(parsed.documentName).toBe('Jigawa Plot 04 Drone Survey');
      expect(parsed.boundaries).toHaveLength(1);
      expect(parsed.tracks).toHaveLength(1);
      expect(parsed.waypoints).toHaveLength(1);
      expect(parsed.derivedBoundary).toBeNull();

      const boundary = parsed.boundaries[0];
      expect(boundary.name).toBe('Plot Perimeter');
      expect(boundary.outerRing).toHaveLength(5);
      expect(boundary.closedRingGeoJson).toHaveLength(5);
      expect(boundary.closedRingGeoJson[0]).toEqual([9.349, 12.154]);
      expect(boundary.areaHectares).toBeGreaterThan(1.0);
      expect(boundary.areaHectares).toBeLessThan(1.5);
      expect(boundary.perimeterMeters).toBeGreaterThan(400);

      const track = parsed.tracks[0];
      expect(track.name).toBe('Survey Flight Path');
      expect(track.waypoints).toHaveLength(3);
      expect(track.durationSeconds).toBe(120);
      expect(track.minAltitudeMeters).toBe(420);
      expect(track.maxAltitudeMeters).toBe(430);
      expect(track.avgAltitudeMeters).toBe(425);
      expect(track.totalDistanceMeters).toBeGreaterThan(150);

      expect(parsed.waypoints[0].name).toBe('Takeoff Home');
      expect(parsed.waypoints[0].description).toBe('Launch pad & calibration point');
      expect(parsed.regionGeohash).toHaveLength(5);
      expect(parsed.perimeterCommitmentHash).toMatch(/^[0-9a-f]{64}$/);
    });

    it('supports KML LineString, MultiGeometry, innerBoundaryIs holes, and unclosed ring warning', () => {
      const kmlWithHoleAndUnclosed = `<kml xmlns="http://www.opengis.net/kml/2.2">
        <Placemark>
          <name>Donut Plot</name>
          <MultiGeometry>
            <Polygon>
              <outerBoundaryIs>
                <LinearRing>
                  <coordinates>0,0 0.01,0 0.01,0.01 0,0.01</coordinates>
                </LinearRing>
              </outerBoundaryIs>
              <innerBoundaryIs>
                <LinearRing>
                  <coordinates>0.002,0.002 0.004,0.002 0.004,0.004 0.002,0.004 0.002,0.002</coordinates>
                </LinearRing>
              </innerBoundaryIs>
            </Polygon>
            <LineString>
              <coordinates>0,0 0.005,0.005 0.01,0.01</coordinates>
            </LineString>
          </MultiGeometry>
        </Placemark>
      </kml>`;

      const parsed = parseFlightLog(kmlWithHoleAndUnclosed);
      expect(parsed.boundaries).toHaveLength(1);
      expect(parsed.boundaries[0].innerRings).toHaveLength(1);
      expect(parsed.boundaries[0].outerRing).toHaveLength(5);
      expect(parsed.tracks).toHaveLength(1);
      expect(parsed.warnings.some((w) => w.code === 'UNCLOSED_RING_AUTO_CLOSED')).toBe(true);
      // Outer ~123 ha minus inner ~4.9 ha
      expect(parsed.boundaries[0].areaHectares).toBeGreaterThan(110);
      expect(parsed.boundaries[0].areaHectares).toBeLessThan(122);
    });

    it('rejects malformed XML tags and missing kml root', () => {
      expect(() =>
        parseFlightLog('<kml><Placemark><Point><coordinates>0,0</coordinates></Placemark></kml>')
      ).toThrowError(FlightLogParseError);

      expect(() => parseFlightLog('<Document><name>No KML root</name></Document>')).toThrowError(
        FlightLogParseError
      );
    });
  });

  describe('GeoJSON parsing', () => {
    it('parses FeatureCollection with Polygon, LineString, and Point features', () => {
      const parsed = parseFlightLog(SAMPLE_GEOJSON, { fileName: 'amazon.geojson' });

      expect(parsed.format).toBe('geojson');
      expect(parsed.documentName).toBe('Amazon Buffer Block B');
      expect(parsed.boundaries).toHaveLength(1);
      expect(parsed.tracks).toHaveLength(1);
      expect(parsed.waypoints).toHaveLength(1);

      expect(parsed.boundaries[0].name).toBe('Reforestation Boundary');
      expect(parsed.boundaries[0].areaHectares).toBeGreaterThan(1.0);
      expect(parsed.tracks[0].durationSeconds).toBe(150);
      expect(parsed.metrics.minAltitudeMeters).toBe(120);
      expect(parsed.metrics.maxAltitudeMeters).toBe(195);
    });

    it('computes a compact bounding box for tracks crossing the antimeridian', () => {
      const antimeridianTrack = JSON.stringify({
        type: 'LineString',
        coordinates: [
          [179.8, 10],
          [-179.8, 10.1],
        ],
      });

      const parsed = parseFlightLog(antimeridianTrack);

      expect(parsed.bbox.west).toBeCloseTo(179.8, 6);
      expect(parsed.bbox.east).toBeCloseTo(-179.8, 6);
      expect(parsed.bbox.north).toBeCloseTo(10.1, 6);
      expect(parsed.bbox.south).toBeCloseTo(10, 6);
      expect(parsed.regionGeohash).toHaveLength(5);
    });

    it('derives a convex-hull boundary when GeoJSON only contains a flight track', () => {
      const trackOnlyGeoJson = JSON.stringify({
        type: 'Feature',
        properties: { name: 'Perimeter Flight Track' },
        geometry: {
          type: 'LineString',
          coordinates: [
            [8.5, 12.0, 80],
            [8.502, 12.0, 82],
            [8.502, 12.002, 85],
            [8.5, 12.002, 81],
          ],
        },
      });

      const parsed = parseFlightLog(trackOnlyGeoJson);
      expect(parsed.boundaries).toHaveLength(0);
      expect(parsed.derivedBoundary).not.toBeNull();
      expect(parsed.derivedBoundary!.areaHectares).toBeGreaterThan(4);
      expect(parsed.metrics.totalAreaHectares).toBeGreaterThan(4);
      expect(parsed.warnings.some((w) => w.code === 'DERIVED_BOUNDARY_FROM_TRACK')).toBe(true);
    });

    it('supports MultiPolygon and GeometryCollection', () => {
      const multi = JSON.stringify({
        type: 'GeometryCollection',
        geometries: [
          {
            type: 'MultiPolygon',
            coordinates: [
              [
                [
                  [3.0, 10.0],
                  [3.001, 10.0],
                  [3.001, 10.001],
                  [3.0, 10.001],
                  [3.0, 10.0],
                ],
              ],
            ],
          },
        ],
      });

      const parsed = parseFlightLog(multi);
      expect(parsed.boundaries).toHaveLength(1);
      expect(parsed.boundaries[0].areaHectares).toBeGreaterThan(1);
    });

    it('skips null feature geometries in a FeatureCollection with a warning', () => {
      const collectionWithNull = JSON.stringify({
        type: 'FeatureCollection',
        features: [
          { type: 'Feature', properties: {}, geometry: null },
          {
            type: 'Feature',
            properties: { name: 'Beacon' },
            geometry: { type: 'Point', coordinates: [9.0, 12.0] },
          },
        ],
      });

      const parsed = parseFlightLog(collectionWithNull);
      expect(parsed.waypoints).toHaveLength(1);
      expect(parsed.warnings.some((w) => w.code === 'NULL_FEATURE_GEOMETRY')).toBe(true);
    });
  });

  describe('validation and error cases', () => {
    it('rejects empty inputs and oversized files', () => {
      expect(() => parseFlightLog('   ')).toThrowError(/empty/i);
      expect(() => parseFlightLog(SAMPLE_GEOJSON, { maxBytes: 50 })).toThrowError(/maximum/i);
    });

    it('rejects out-of-range coordinates', () => {
      const badLat = JSON.stringify({
        type: 'Point',
        coordinates: [10, 95],
      });
      expect(() => parseFlightLog(badLat)).toThrowError(/Latitude 95 is out of valid range/);

      const badLng = JSON.stringify({
        type: 'Point',
        coordinates: [181, 10],
      });
      expect(() => parseFlightLog(badLng)).toThrowError(/Longitude 181 is out of valid range/);
    });

    it('rejects malformed JSON and polygons with fewer than 3 vertices', () => {
      expect(() => parseFlightLog('{bad json', { format: 'geojson' })).toThrowError(
        FlightLogParseError
      );

      const tinyPolygon = JSON.stringify({
        type: 'Polygon',
        coordinates: [
          [
            [0, 0],
            [1, 1],
          ],
        ],
      });
      expect(() => parseFlightLog(tinyPolygon)).toThrowError(/at least 3 vertices/);
    });
  });

  describe('commitment hashing and expected boundary comparison', () => {
    it('produces deterministic SHA-256 commitment hashes regardless of format when coordinates match', () => {
      const kmlSame = `<kml><Placemark><Polygon><outerBoundaryIs><LinearRing><coordinates>
        9.349000,12.154000 9.350000,12.154000 9.350000,12.155000 9.349000,12.155000 9.349000,12.154000
      </coordinates></LinearRing></outerBoundaryIs></Polygon></Placemark></kml>`;
      const geoJsonSame = JSON.stringify({
        type: 'Polygon',
        coordinates: [
          [
            [9.349, 12.154],
            [9.35, 12.154],
            [9.35, 12.155],
            [9.349, 12.155],
            [9.349, 12.154],
          ],
        ],
      });

      const a = parseFlightLog(kmlSame);
      const b = parseFlightLog(geoJsonSame);
      expect(a.perimeterCommitmentHash).toBe(b.perimeterCommitmentHash);
      expect(computePerimeterCommitmentHash(a.boundaries, a.tracks, a.waypoints)).toBe(
        a.perimeterCommitmentHash
      );
    });

    it('compares surveyed boundary against expected plot polygon', () => {
      const parsed = parseFlightLog(SAMPLE_KML_POLYGON_AND_TRACK);
      const surveyed = parsed.boundaries[0];

      const aligned = compareBoundaryWithExpected(surveyed, [
        [12.154, 9.349],
        [12.154, 9.35],
        [12.155, 9.35],
        [12.155, 9.349],
      ]);
      expect(aligned.intersectsExpected).toBe(true);
      expect(aligned.status).toBe('within_tolerance');
      expect(aligned.areaVariancePercent).toBeLessThan(1);

      const disjoint = compareBoundaryWithExpected(surveyed, [
        [0.0, 0.0],
        [0.0, 0.01],
        [0.01, 0.01],
        [0.01, 0.0],
      ]);
      expect(disjoint.intersectsExpected).toBe(false);
      expect(disjoint.status).toBe('disjoint');
    });

    it('returns null from deriveBoundaryFromPoints when points are collinear or fewer than 3', () => {
      expect(deriveBoundaryFromPoints([{ lat: 0, lng: 0 }])).toBeNull();
      expect(
        deriveBoundaryFromPoints([
          { lat: 0, lng: 0 },
          { lat: 1, lng: 1 },
          { lat: 2, lng: 2 },
        ])
      ).toBeNull();
    });

    it('builds a Soroban-compatible LocationProof from parsed flight log', () => {
      const parsed = parseFlightLog(SAMPLE_KML_POLYGON_AND_TRACK);
      const proof = buildBoundaryLocationProof(parsed, 42, true);
      expect(proof.commitment).toBe(parsed.perimeterCommitmentHash);
      expect(proof.nonce).toBe(42);
      expect(proof.inRegion).toBe(true);
      expect(proof.generatedAt).toBeGreaterThan(0);

      expect(() => buildBoundaryLocationProof(parsed, -1)).toThrowError(FlightLogParseError);
    });
  });
});
