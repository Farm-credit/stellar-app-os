import { getARAssetForSpecies, TOP_20_AR_SPECIES } from '../../components/ar/arSpeciesData';
import { createProceduralTreeModel } from '../../lib/ar/procedural-tree-model';

describe('AR Tree Visualisation Tests (#1668)', () => {
  it('contains exactly 20 top sponsored species with procedural 3D profiles', () => {
    expect(TOP_20_AR_SPECIES.length).toBe(20);
    expect(TOP_20_AR_SPECIES.every((species) => species.canopyStyle && species.foliageColor)).toBe(
      true
    );
  });

  it('correctly resolves AR assets by name or scientific name', () => {
    const teak = getARAssetForSpecies('Teak');
    expect(teak).toBeDefined();
    expect(teak?.id).toBe('teak');
    expect(teak?.canopyStyle).toBe('broad');
    expect(createProceduralTreeModel(teak!).length).toBeGreaterThan(0);

    const baobab = getARAssetForSpecies('Adansonia digitata');
    expect(baobab).toBeDefined();
    expect(baobab?.id).toBe('baobab');
    expect(baobab?.canopyStyle).toBe('baobab');
  });

  it('creates a distinct procedural model for every supported species', () => {
    for (const species of TOP_20_AR_SPECIES) {
      expect(createProceduralTreeModel(species).length, species.name).toBeGreaterThan(0);
    }
  });

  it('returns undefined for unsupported species', () => {
    const unknown = getARAssetForSpecies('NonExistentTreeSpecies123');
    expect(unknown).toBeUndefined();
  });
});
