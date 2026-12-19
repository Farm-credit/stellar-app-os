import { describe, it, expect, vi } from 'vitest';
import {
  computeBoundingBox,
  buildNasaGibsImageUrl,
  computeCanopyCoveragePercent,
  classifyCanopyDensity,
  fetchAnnualSatelliteSnapshots,
} from '../timelapse';

describe('satellite timelapse service', () => {
  describe('computeBoundingBox', () => {
    it('computes a padded bounding box from polygon coordinates', () => {
      const bbox = computeBoundingBox([
        [-55.2, -3.5],
        [-54.8, -3.5],
        [-54.8, -4.2],
        [-55.2, -4.2],
      ]);

      expect(bbox.west).toBeLessThan(-55.2);
      expect(bbox.east).toBeGreaterThan(-54.8);
      expect(bbox.south).toBeLessThan(-4.2);
      expect(bbox.north).toBeGreaterThan(-3.5);
    });

    it('falls back to center lat/lng when polygon is absent', () => {
      const bbox = computeBoundingBox(undefined, 10.0, 20.0);
      expect(bbox.west).toBeCloseTo(19.65, 2);
      expect(bbox.east).toBeCloseTo(20.35, 2);
      expect(bbox.south).toBeCloseTo(9.65, 2);
      expect(bbox.north).toBeCloseTo(10.35, 2);
    });
  });

  describe('buildNasaGibsImageUrl', () => {
    it('constructs a valid NASA GIBS open-access WMS GetMap URL', () => {
      const url = buildNasaGibsImageUrl(
        { west: -55.5, south: -4.5, east: -54.5, north: -3.5 },
        '2024-07-15'
      );

      expect(url).toContain('https://gibs.earthdata.nasa.gov/wms/epsg4326/best/wms.cgi');
      expect(url).toContain('SERVICE=WMS');
      expect(url).toContain('REQUEST=GetMap');
      expect(url).toContain('TIME=2024-07-15');
      expect(url).toContain('BBOX=-55.5%2C-4.5%2C-54.5%2C-3.5');
    });
  });

  describe('computeCanopyCoveragePercent', () => {
    it('returns 0 for bare soil or negative NDVI', () => {
      expect(computeCanopyCoveragePercent(-0.2)).toBe(0);
      expect(computeCanopyCoveragePercent(0.12)).toBe(0);
    });

    it('returns 100 for dense vegetation NDVI >= 0.82', () => {
      expect(computeCanopyCoveragePercent(0.82)).toBe(100);
      expect(computeCanopyCoveragePercent(0.95)).toBe(100);
    });

    it('computes fractional vegetation cover percentage for intermediate NDVI', () => {
      // Midpoint NDVI = 0.47 -> normalized = 0.5 -> FVC = 25%
      expect(computeCanopyCoveragePercent(0.47)).toBe(25);
    });
  });

  describe('classifyCanopyDensity', () => {
    it('classifies canopy coverage tiers accurately', () => {
      expect(classifyCanopyDensity(82)).toBe('Dense Canopy');
      expect(classifyCanopyDensity(60)).toBe('Established Forest');
      expect(classifyCanopyDensity(35)).toBe('Regenerating Canopy');
      expect(classifyCanopyDensity(15)).toBe('Early Establishment');
    });
  });

  describe('fetchAnnualSatelliteSnapshots', () => {
    it('uses Sentinel-2 STAC open-access API metadata when available', async () => {
      const mockFetch = vi.fn().mockImplementation(async (_url: string, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body ?? '{}')) as { datetime?: string };
        const year = body.datetime?.slice(0, 4) ?? '2022';
        const vegPct = year === '2022' ? 45 : year === '2023' ? 58 : 72;

        return {
          ok: true,
          json: async () => ({
            features: [
              {
                id: `S2A_MSIL2A_${year}0710`,
                properties: {
                  datetime: `${year}-07-10T14:22:00Z`,
                  'eo:cloud_cover': 4.2,
                  's2:vegetation_percentage': vegPct,
                },
                assets: {
                  thumbnail: { href: `https://example.org/s2/${year}.jpg` },
                },
              },
            ],
          }),
        } as unknown as Response;
      });

      const result = await fetchAnnualSatelliteSnapshots({
        projectId: 'proj-001',
        projectName: 'Amazon Rainforest Reforestation',
        startDate: '2022-03-15',
        endYear: 2024,
        fetchFn: mockFetch as unknown as typeof fetch,
      });

      expect(result.snapshots).toHaveLength(3);
      expect(result.snapshots.map((s) => s.year)).toEqual([2022, 2023, 2024]);
      expect(result.snapshots[0].source).toContain('Sentinel-2');
      expect(result.snapshots[0].imageUrl).toBe('https://example.org/s2/2022.jpg');
      expect(result.snapshots[2].canopyCoveragePercent).toBeGreaterThan(
        result.snapshots[0].canopyCoveragePercent
      );
      expect(result.summary.totalCanopyGainPercent).toBeGreaterThan(0);
      expect(result.dataSources).toContain('ESA Copernicus Sentinel-2 L2A (Earth Search STAC)');
    });

    it('gracefully falls back to NASA GIBS open-access WMS when STAC is unreachable', async () => {
      const failingFetch = vi.fn().mockRejectedValue(new Error('Network offline'));

      const result = await fetchAnnualSatelliteSnapshots({
        projectId: 'proj-001',
        startDate: '2022-03-15',
        endYear: 2025,
        baselineCanopyPercent: 40,
        fetchFn: failingFetch as unknown as typeof fetch,
      });

      expect(result.snapshots).toHaveLength(4);
      expect(result.snapshots[0].imageUrl).toContain('gibs.earthdata.nasa.gov');
      expect(result.snapshots[0].source).toContain('NASA GIBS');
      expect(result.summary.baselineYear).toBe(2022);
      expect(result.summary.latestYear).toBe(2025);
      expect(result.summary.latestCanopyPercent).toBeGreaterThan(
        result.summary.baselineCanopyPercent
      );
    });
  });
});
