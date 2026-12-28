export interface ARSpeciesAsset {
  id: string;
  name: string;
  scientificName: string;
  scale: [number, number, number];
  canopyStyle:
    'broad' | 'columnar' | 'mangrove' | 'palm' | 'baobab' | 'conical' | 'umbrella' | 'round';
  foliageColor: string;
}

export const TOP_20_AR_SPECIES: ARSpeciesAsset[] = [
  {
    id: 'teak',
    name: 'Teak',
    scientificName: 'Tectona grandis',
    scale: [1, 1, 1],
    canopyStyle: 'broad',
    foliageColor: '#3f8f45',
  },
  {
    id: 'moringa',
    name: 'Moringa',
    scientificName: 'Moringa oleifera',
    scale: [1, 1, 1],
    canopyStyle: 'columnar',
    foliageColor: '#72a84f',
  },
  {
    id: 'eucalyptus',
    name: 'Eucalyptus',
    scientificName: 'Eucalyptus globulus',
    scale: [1, 1, 1],
    canopyStyle: 'columnar',
    foliageColor: '#609a79',
  },
  {
    id: 'mangrove',
    name: 'Red Mangrove',
    scientificName: 'Rhizophora mangle',
    scale: [1, 1, 1],
    canopyStyle: 'mangrove',
    foliageColor: '#398557',
  },
  {
    id: 'neem',
    name: 'Neem',
    scientificName: 'Azadirachta indica',
    scale: [1, 1, 1],
    canopyStyle: 'broad',
    foliageColor: '#4a984c',
  },
  {
    id: 'shea',
    name: 'Shea Tree',
    scientificName: 'Vitellaria paradoxa',
    scale: [1, 1, 1],
    canopyStyle: 'umbrella',
    foliageColor: '#63934d',
  },
  {
    id: 'acacia',
    name: 'Acacia',
    scientificName: 'Acacia senegal',
    scale: [1, 1, 1],
    canopyStyle: 'umbrella',
    foliageColor: '#718c45',
  },
  {
    id: 'baobab',
    name: 'African Baobab',
    scientificName: 'Adansonia digitata',
    scale: [1.2, 1.2, 1.2],
    canopyStyle: 'baobab',
    foliageColor: '#63894d',
  },
  {
    id: 'cocoa',
    name: 'Cocoa Tree',
    scientificName: 'Theobroma cacao',
    scale: [1, 1, 1],
    canopyStyle: 'broad',
    foliageColor: '#3c8450',
  },
  {
    id: 'cashew',
    name: 'Cashew',
    scientificName: 'Anacardium occidentale',
    scale: [1, 1, 1],
    canopyStyle: 'umbrella',
    foliageColor: '#4a934b',
  },
  {
    id: 'avocado',
    name: 'Avocado',
    scientificName: 'Persea americana',
    scale: [1, 1, 1],
    canopyStyle: 'broad',
    foliageColor: '#367d46',
  },
  {
    id: 'mango',
    name: 'Mango',
    scientificName: 'Mangifera indica',
    scale: [1, 1, 1],
    canopyStyle: 'umbrella',
    foliageColor: '#3d8a3e',
  },
  {
    id: 'oil-palm',
    name: 'Oil Palm',
    scientificName: 'Elaeis guineensis',
    scale: [1, 1, 1],
    canopyStyle: 'palm',
    foliageColor: '#388452',
  },
  {
    id: 'gmelina',
    name: 'Gmelina',
    scientificName: 'Gmelina arborea',
    scale: [1, 1, 1],
    canopyStyle: 'conical',
    foliageColor: '#5c9942',
  },
  {
    id: 'pine',
    name: 'Caribbean Pine',
    scientificName: 'Pinus caribaea',
    scale: [1, 1, 1],
    canopyStyle: 'conical',
    foliageColor: '#286e44',
  },
  {
    id: 'iroko',
    name: 'Iroko',
    scientificName: 'Milicia excelsa',
    scale: [1.1, 1.1, 1.1],
    canopyStyle: 'broad',
    foliageColor: '#588f4a',
  },
  {
    id: 'mahogany',
    name: 'African Mahogany',
    scientificName: 'Khaya ivorensis',
    scale: [1, 1, 1],
    canopyStyle: 'columnar',
    foliageColor: '#46874a',
  },
  {
    id: 'cb-wood',
    name: 'Blackwood',
    scientificName: 'Dalbergia melanoxylon',
    scale: [1, 1, 1],
    canopyStyle: 'broad',
    foliageColor: '#647d3c',
  },
  {
    id: 'cacao',
    name: 'Wild Cacao',
    scientificName: 'Theobroma sylvestre',
    scale: [1, 1, 1],
    canopyStyle: 'broad',
    foliageColor: '#4d9852',
  },
  {
    id: 'citrus',
    name: 'Citrus / Orange',
    scientificName: 'Citrus sinensis',
    scale: [1, 1, 1],
    canopyStyle: 'round',
    foliageColor: '#4f953b',
  },
];

export function getARAssetForSpecies(speciesName: string): ARSpeciesAsset | undefined {
  const query = speciesName.toLowerCase().trim();
  return TOP_20_AR_SPECIES.find(
    (species) =>
      species.id === query ||
      species.name.toLowerCase() === query ||
      species.scientificName.toLowerCase() === query
  );
}
