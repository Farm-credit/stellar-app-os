import { afterEach, describe, expect, it, vi } from 'vitest';
import { TREE_SPECIES } from '@/lib/constants/species';
import {
  HANDBOOK_SECTIONS,
  SPECIES_PLANTING_GUIDES,
  getHandbookEntries,
  getPlantingGuide,
  searchHandbook,
  wateringIntervalDays,
} from './plantingGuide';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('species planting guide (#1920)', () => {
  it('has exactly one guide for every tree species', () => {
    const slugs = SPECIES_PLANTING_GUIDES.map((guide) => guide.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
    expect([...slugs].sort()).toEqual(TREE_SPECIES.map((s) => s.slug).sort());
  });

  it('covers identification, soil, watering and pruning for each species', () => {
    for (const guide of SPECIES_PLANTING_GUIDES) {
      const { identification, soil, watering, pruning } = guide;
      expect(identification.keyFeature, guide.slug).not.toHaveLength(0);
      expect(identification.leaves, guide.slug).not.toHaveLength(0);
      expect(identification.bark, guide.slug).not.toHaveLength(0);
      expect(soil.preparation.length, guide.slug).toBeGreaterThan(0);
      expect(soil.phRange[0], guide.slug).toBeLessThan(soil.phRange[1]);
      expect(pruning.techniques.length, guide.slug).toBeGreaterThan(0);
      expect(guide.spacingMeters, guide.slug).toBeGreaterThan(0);
      if (!watering.tidal) {
        expect(watering.establishmentIntervalDays, guide.slug).toBeGreaterThan(0);
        expect(watering.establishedIntervalDays, guide.slug).toBeGreaterThan(
          watering.establishmentIntervalDays
        );
        expect(watering.litresPerWatering, guide.slug).toBeGreaterThan(0);
      }
    }
  });

  it('includes soil preparation, watering and pruning handbook sections', () => {
    expect(HANDBOOK_SECTIONS.map((s) => s.id)).toEqual(['soil', 'watering', 'pruning']);
    for (const section of HANDBOOK_SECTIONS) expect(section.steps.length).toBeGreaterThan(0);
  });

  it('joins guides with display names in catalogue order', () => {
    const entries = getHandbookEntries();
    expect(entries.map((e) => e.name)).toEqual(TREE_SPECIES.map((s) => s.name));
  });

  it('warns once and returns undefined for an unknown species', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(getPlantingGuide('unknown-tree')).toBeUndefined();
    expect(getPlantingGuide('unknown-tree')).toBeUndefined();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toContain('unknown-tree');
  });

  describe('wateringIntervalDays', () => {
    it('uses the establishment interval, then the established interval', () => {
      const teak = getPlantingGuide('teak')!.watering;
      expect(wateringIntervalDays('teak', 0)).toBe(teak.establishmentIntervalDays);
      expect(wateringIntervalDays('teak', teak.establishmentMonths)).toBe(
        teak.establishedIntervalDays
      );
    });

    it('returns null for tidal mangroves and unknown species', () => {
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      expect(wateringIntervalDays('mangrove', 1)).toBeNull();
      expect(wateringIntervalDays('not-a-tree', 1)).toBeNull();
    });

    it('warns and falls back to the establishment schedule for an invalid age', () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      expect(wateringIntervalDays('neem', -2)).toBe(
        getPlantingGuide('neem')!.watering.establishmentIntervalDays
      );
      expect(warn).toHaveBeenCalled();
    });
  });

  describe('searchHandbook', () => {
    const entries = getHandbookEntries();

    it('returns every species for an empty query', () => {
      expect(searchHandbook(entries, '  ')).toHaveLength(entries.length);
    });

    it('matches names and identification cues case-insensitively', () => {
      expect(searchHandbook(entries, 'BAOBAB').map((e) => e.slug)).toEqual(['baobab']);
      expect(searchHandbook(entries, 'latex').map((e) => e.slug)).toContain('iroko');
      expect(searchHandbook(entries, 'needles').map((e) => e.slug)).toContain('pine');
    });

    it('returns nothing when no species matches', () => {
      expect(searchHandbook(entries, 'zzzz')).toHaveLength(0);
    });
  });
});
