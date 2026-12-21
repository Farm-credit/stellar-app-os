import { describe, expect, it } from 'vitest';
import { TREE_SPECIES } from '@/lib/constants/species';
import {
  AVAILABLE_AR_MODEL_SLUGS,
  getARModelSpec,
  getCanonicalARModelSpecs,
  hasAvailableARModel,
  resolveARRenderMode,
  resolveSpeciesSlug,
} from './models';

describe('canonical AR species model resolver', () => {
  it('derives specs exclusively from the 15 canonical TREE_SPECIES entries', () => {
    const specs = getCanonicalARModelSpecs();
    expect(specs).toHaveLength(TREE_SPECIES.length);
    expect(specs).toHaveLength(15);

    const specSlugs = specs.map((spec) => spec.slug);
    expect(specSlugs).toEqual(TREE_SPECIES.map((entry) => entry.slug));
  });

  it('resolves expected GLB and USDZ paths by display name or canonical slug', () => {
    const byName = getARModelSpec('African Mahogany');
    expect(byName).toEqual({
      slug: 'mahogany',
      name: 'African Mahogany',
      glbUrl: '/models/mahogany.glb',
      usdzUrl: '/models/mahogany.usdz',
      available: false,
    });

    const bySlug = getARModelSpec('  LOCUST_BEAN ');
    expect(bySlug).toEqual({
      slug: 'locust_bean',
      name: 'African Locust Bean',
      glbUrl: '/models/locust_bean.glb',
      usdzUrl: '/models/locust_bean.usdz',
      available: false,
    });
  });

  it('resolves canonical slugs and rejects unknown or unapproved species', () => {
    expect(resolveSpeciesSlug('Teak')).toBe('teak');
    expect(resolveSpeciesSlug('bamboo')).toBe('bamboo');
    expect(resolveSpeciesSlug('Cocoa Tree')).toBeNull();
    expect(resolveSpeciesSlug('UnknownSpecies')).toBeNull();
    expect(resolveSpeciesSlug('   ')).toBeNull();
    expect(getARModelSpec('Mango')).toBeNull();
  });

  it('marks no 3D models available until licensed assets are added', () => {
    expect(AVAILABLE_AR_MODEL_SLUGS.size).toBe(0);
    expect(hasAvailableARModel('Teak')).toBe(false);
    expect(resolveARRenderMode('Teak')).toEqual({
      mode: 'svg-fallback',
      spec: {
        slug: 'teak',
        name: 'Teak',
        glbUrl: '/models/teak.glb',
        usdzUrl: '/models/teak.usdz',
        available: false,
      },
    });
  });

  it('falls back to SVG for unknown species even when models exist', () => {
    const available = new Set(['teak']);
    expect(resolveARRenderMode('UnknownTree', { availableSlugs: available })).toEqual({
      mode: 'svg-fallback',
      spec: null,
    });
  });

  it('selects model-3d only when a canonical slug is explicitly available', () => {
    const available = new Set(['teak']);
    expect(hasAvailableARModel('Teak', available)).toBe(true);
    expect(hasAvailableARModel('Moringa', available)).toBe(false);
    expect(resolveARRenderMode('Teak', { availableSlugs: available })).toEqual({
      mode: 'model-3d',
      spec: {
        slug: 'teak',
        name: 'Teak',
        glbUrl: '/models/teak.glb',
        usdzUrl: '/models/teak.usdz',
        available: true,
      },
    });
  });
});
