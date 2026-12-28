/**
 * Species identification guide and planting tips quick reference — Issue #1920.
 *
 * One entry per slug in `TREE_SPECIES`, covering how to recognise the tree in
 * the field and how to prepare soil, water and prune it. General handbook
 * sections apply to every species. Rendered by `/planter/handbook`.
 */
import { TREE_SPECIES } from '@/lib/constants/species';

/** Leaf form, used to pick the illustration shown for each species. */
export type LeafShape = 'broad' | 'compound' | 'palmate' | 'needle' | 'grass' | 'succulent';

export type Sunlight = 'full sun' | 'full sun to partial shade';

export interface SpeciesIdentification {
  leafShape: LeafShape;
  leaves: string;
  bark: string;
  form: string;
  /** The single quickest field cue that tells this species apart. */
  keyFeature: string;
}

export interface SoilGuidance {
  preferred: string;
  /** Tolerated soil pH range [min, max]. */
  phRange: [number, number];
  preparation: string[];
}

export interface WateringGuidance {
  /** True for intertidal species that are watered by the tide, not by hand. */
  tidal: boolean;
  /** Days between waterings while the seedling establishes (dry weather). */
  establishmentIntervalDays: number;
  /** How long the establishment schedule lasts, months after planting. */
  establishmentMonths: number;
  /** Days between waterings after establishment, in the dry season only. */
  establishedIntervalDays: number;
  /** Litres per seedling per watering during establishment. */
  litresPerWatering: number;
  notes: string;
}

export interface PruningGuidance {
  timing: string;
  techniques: string[];
}

export interface SpeciesPlantingGuide {
  slug: string;
  identification: SpeciesIdentification;
  soil: SoilGuidance;
  watering: WateringGuidance;
  pruning: PruningGuidance;
  spacingMeters: number;
  sunlight: Sunlight;
}

export interface HandbookSection {
  id: 'soil' | 'watering' | 'pruning';
  title: string;
  summary: string;
  steps: string[];
}

/** Practices that apply to every species. */
export const HANDBOOK_SECTIONS: readonly HandbookSection[] = [
  {
    id: 'soil',
    title: 'Soil preparation',
    summary: 'Good establishment starts below ground. Prepare pits before the rains arrive.',
    steps: [
      'Clear weeds and grass in a 1 m circle around each planting spot.',
      'Dig a pit about 45 cm wide and 45 cm deep; keep dark topsoil and pale subsoil in separate piles.',
      'Mix the topsoil with 2–3 handfuls of well-rotted compost or manure; never use fresh manure.',
      'Refill with the topsoil mix first so the richest soil sits around the roots.',
      'Plant with the root collar level with the ground, firm the soil gently and leave a shallow basin to catch water.',
      'Spread 5–10 cm of mulch in a ring, keeping it a hand-width away from the stem.',
    ],
  },
  {
    id: 'watering',
    title: 'Watering intervals',
    summary: 'Water deeply and less often so roots grow down, not just near the surface.',
    steps: [
      'Water thoroughly on planting day, even if the soil looks damp.',
      'Water early in the morning or late afternoon to reduce evaporation.',
      'Before watering, push a finger 5 cm into the soil: if it is still moist, wait a day.',
      'Follow the species schedule below and lengthen the interval as the tree establishes.',
      'After establishment, water only during long dry spells.',
      'Avoid waterlogging: yellowing lower leaves and sour-smelling soil mean too much water.',
    ],
  },
  {
    id: 'pruning',
    title: 'Pruning techniques',
    summary: 'Prune little and often to shape a strong tree; never strip the canopy.',
    steps: [
      'Use clean, sharp tools and wipe blades with alcohol or diluted bleach between trees.',
      'Remove dead, diseased, damaged and crossing branches first.',
      'Cut just outside the branch collar (the swollen ring at the base of a branch); do not leave stubs or cut flush.',
      'For branches thicker than a thumb, use three cuts: undercut, top cut further out, then a final cut at the collar.',
      'Never remove more than a quarter of the living canopy in one year.',
      'Do formative pruning in the first 3 years to keep a single strong leading stem.',
    ],
  },
];

const AT_PLANTING = 'Water immediately after planting.';

export const SPECIES_PLANTING_GUIDES: readonly SpeciesPlantingGuide[] = [
  {
    slug: 'teak',
    identification: {
      leafShape: 'broad',
      leaves: 'Very large, oval, rough like sandpaper above; 30–60 cm long, opposite pairs.',
      bark: 'Light grey-brown, thin, peeling in long narrow strips.',
      form: 'Tall straight trunk with a rounded crown; deciduous in the dry season.',
      keyFeature: 'Huge sandpaper-textured leaves that stain red when crushed.',
    },
    soil: {
      preferred: 'Deep, well-drained loam rich in calcium',
      phRange: [6.5, 7.5],
      preparation: [
        'Avoid waterlogged or heavy clay sites; teak roots rot in standing water.',
        'Add wood ash or crushed limestone to acidic soils.',
      ],
    },
    watering: {
      tidal: false,
      establishmentIntervalDays: 3,
      establishmentMonths: 3,
      establishedIntervalDays: 14,
      litresPerWatering: 5,
      notes: `${AT_PLANTING} Drought tolerant once established.`,
    },
    pruning: {
      timing: 'Dry season, when the tree is leafless.',
      techniques: [
        'Remove competing leaders to keep one straight stem.',
        'Lift lower branches gradually up to one-third of tree height for clear timber.',
      ],
    },
    spacingMeters: 3,
    sunlight: 'full sun',
  },
  {
    slug: 'moringa',
    identification: {
      leafShape: 'compound',
      leaves: 'Feathery, 2–3 times divided, with many small oval leaflets 1–2 cm long.',
      bark: 'Pale whitish-grey, soft and corky.',
      form: 'Slender, fast-growing small tree with drooping branches and long seed pods.',
      keyFeature: 'Long ridged “drumstick” pods hanging from lacy foliage.',
    },
    soil: {
      preferred: 'Light sandy or loamy soil with good drainage',
      phRange: [6.0, 7.5],
      preparation: [
        'Raise beds or mounds on heavy soils to prevent root rot.',
        'Work in compost; moringa responds quickly to organic matter.',
      ],
    },
    watering: {
      tidal: false,
      establishmentIntervalDays: 2,
      establishmentMonths: 2,
      establishedIntervalDays: 10,
      litresPerWatering: 3,
      notes: `${AT_PLANTING} Overwatering is the most common cause of seedling loss.`,
    },
    pruning: {
      timing: 'Any time; best after harvests.',
      techniques: [
        'Pinch or cut the main shoot at about 1 m to encourage bushy, harvestable growth.',
        'Cut back by up to half yearly to keep leaves and pods within reach.',
      ],
    },
    spacingMeters: 3,
    sunlight: 'full sun',
  },
  {
    slug: 'eucalyptus',
    identification: {
      leafShape: 'broad',
      leaves: 'Long, narrow, sickle-shaped, hanging vertically; strongly aromatic when crushed.',
      bark: 'Smooth and shedding in ribbons, revealing cream, grey or pinkish patches.',
      form: 'Very tall, straight trunk with an open, light crown.',
      keyFeature: 'Medicinal menthol smell from crushed leaves.',
    },
    soil: {
      preferred: 'Wide range; deep, well-drained soils give the best growth',
      phRange: [5.5, 7.5],
      preparation: [
        'Plant away from streams and wells; roots draw heavily on groundwater.',
        'Avoid planting next to crops, which it outcompetes for water.',
      ],
    },
    watering: {
      tidal: false,
      establishmentIntervalDays: 3,
      establishmentMonths: 2,
      establishedIntervalDays: 21,
      litresPerWatering: 4,
      notes: `${AT_PLANTING} Rarely needs watering after the first dry season.`,
    },
    pruning: {
      timing: 'Late dry season.',
      techniques: [
        'Remove double leaders while young.',
        'Coppice at 10–15 cm above ground for regrowth if managing for poles.',
      ],
    },
    spacingMeters: 3,
    sunlight: 'full sun',
  },
  {
    slug: 'mangrove',
    identification: {
      leafShape: 'succulent',
      leaves: 'Thick, glossy, leathery oval leaves in opposite pairs, often salty to the touch.',
      bark: 'Grey to reddish-brown, smooth to slightly fissured.',
      form: 'Shrub or tree standing on arching stilt roots or with pencil-like breathing roots.',
      keyFeature: 'Roots rising out of tidal mud.',
    },
    soil: {
      preferred: 'Soft intertidal mud flooded by brackish or salt water',
      phRange: [6.0, 8.5],
      preparation: [
        'Plant only where mangroves grew before or tidal flow is restored; check the site floods at high tide and drains at low tide.',
        'Push propagules 5–10 cm into the mud, or plant nursery seedlings with the bag removed.',
        'Stake seedlings at exposed sites against wave action.',
      ],
    },
    watering: {
      tidal: true,
      establishmentIntervalDays: 0,
      establishmentMonths: 0,
      establishedIntervalDays: 0,
      litresPerWatering: 0,
      notes:
        'Watered by the tide. Never irrigate with fresh water; check weekly for seedlings washed out.',
    },
    pruning: {
      timing: 'Not usually needed.',
      techniques: ['Do not prune; remove only trapped debris and rubbish from around seedlings.'],
    },
    spacingMeters: 1,
    sunlight: 'full sun',
  },
  {
    slug: 'acacia',
    identification: {
      leafShape: 'compound',
      leaves: 'Fine, feathery leaves divided into many tiny leaflets.',
      bark: 'Rough, dark grey to brown, often fissured.',
      form: 'Spreading, often flat-topped crown; many species carry paired thorns.',
      keyFeature: 'Paired thorns at leaf bases and round yellow or white flower puffs.',
    },
    soil: {
      preferred: 'Sandy, poor or degraded soils; fixes its own nitrogen',
      phRange: [5.0, 8.0],
      preparation: [
        'Compost is optional; acacias thrive on poor soils.',
        'Dig zaï pits or half-moon basins on dry slopes to harvest rainwater.',
      ],
    },
    watering: {
      tidal: false,
      establishmentIntervalDays: 4,
      establishmentMonths: 2,
      establishedIntervalDays: 30,
      litresPerWatering: 3,
      notes: `${AT_PLANTING} Very drought tolerant once roots reach deeper moisture.`,
    },
    pruning: {
      timing: 'Dry season.',
      techniques: [
        'Wear gloves; remove low thorny branches near paths.',
        'Lift the crown gradually to allow grazing or crops underneath.',
      ],
    },
    spacingMeters: 4,
    sunlight: 'full sun',
  },
  {
    slug: 'neem',
    identification: {
      leafShape: 'compound',
      leaves: 'Pinnate leaves with 10–16 curved, toothed leaflets.',
      bark: 'Grey-brown, moderately thick and furrowed.',
      form: 'Evergreen with a dense, rounded crown.',
      keyFeature: 'Saw-toothed curved leaflets with a bitter taste and smell.',
    },
    soil: {
      preferred: 'Well-drained sandy or loamy soil; tolerates poor soils',
      phRange: [6.0, 8.5],
      preparation: [
        'Avoid sites that flood; neem does not tolerate waterlogging.',
        'Mulch generously in hot, dry areas.',
      ],
    },
    watering: {
      tidal: false,
      establishmentIntervalDays: 3,
      establishmentMonths: 3,
      establishedIntervalDays: 21,
      litresPerWatering: 4,
      notes: `${AT_PLANTING} Drought tolerant once established.`,
    },
    pruning: {
      timing: 'After the main fruiting season.',
      techniques: [
        'Shape to a single trunk in the first two years.',
        'Thin the dense crown lightly to let light and air through.',
      ],
    },
    spacingMeters: 5,
    sunlight: 'full sun',
  },
  {
    slug: 'mahogany',
    identification: {
      leafShape: 'compound',
      leaves: 'Pinnate leaves with 3–7 pairs of glossy, oblong leaflets.',
      bark: 'Grey to reddish-brown, flaking in round scales that leave pale patches.',
      form: 'Tall, straight trunk with buttress roots and a broad crown.',
      keyFeature: 'Upright woody fruit capsules splitting into 4–5 parts.',
    },
    soil: {
      preferred: 'Deep, moist, fertile, well-drained soil',
      phRange: [5.5, 7.0],
      preparation: [
        'Add plenty of compost; mahogany is a demanding species.',
        'Plant under light shade or with a nurse crop to reduce shoot borer attack.',
      ],
    },
    watering: {
      tidal: false,
      establishmentIntervalDays: 2,
      establishmentMonths: 4,
      establishedIntervalDays: 10,
      litresPerWatering: 6,
      notes: `${AT_PLANTING} Keep evenly moist through the first dry season.`,
    },
    pruning: {
      timing: 'Start of the rainy season.',
      techniques: [
        'Cut out stems damaged by shoot borers below the damage, then single the strongest new shoot.',
        'Lift lower branches gradually for a clean trunk.',
      ],
    },
    spacingMeters: 5,
    sunlight: 'full sun to partial shade',
  },
  {
    slug: 'baobab',
    identification: {
      leafShape: 'palmate',
      leaves: 'Hand-shaped leaves with 5–7 leaflets; young seedlings have simple leaves.',
      bark: 'Smooth, grey, often shiny and folded; very thick trunk.',
      form: 'Massive swollen trunk with stubby root-like branches; leafless much of the year.',
      keyFeature: 'Enormous bottle-shaped trunk.',
    },
    soil: {
      preferred: 'Well-drained sandy or rocky soil',
      phRange: [6.0, 8.0],
      preparation: [
        'Never plant in heavy clay or low spots that hold water.',
        'Mix coarse sand into the pit on dense soils.',
      ],
    },
    watering: {
      tidal: false,
      establishmentIntervalDays: 5,
      establishmentMonths: 2,
      establishedIntervalDays: 30,
      litresPerWatering: 3,
      notes: `${AT_PLANTING} The trunk stores water; overwatering rots seedlings.`,
    },
    pruning: {
      timing: 'Rarely needed.',
      techniques: [
        'Remove only broken or diseased branches; protect seedlings from browsing animals instead.',
      ],
    },
    spacingMeters: 10,
    sunlight: 'full sun',
  },
  {
    slug: 'bamboo',
    identification: {
      leafShape: 'grass',
      leaves: 'Narrow, lance-shaped leaves on thin side branches.',
      bark: 'No bark: hollow, segmented green culms with raised nodes.',
      form: 'Running grass forming groves of tall straight culms.',
      keyFeature: 'Jointed hollow stems with papery sheaths at the nodes.',
    },
    soil: {
      preferred: 'Moist, fertile, well-drained loam',
      phRange: [5.0, 6.5],
      preparation: [
        'Moso is a running bamboo: dig a 60 cm deep root barrier or a trench to contain rhizomes.',
        'Add plenty of compost; bamboo is a heavy feeder.',
      ],
    },
    watering: {
      tidal: false,
      establishmentIntervalDays: 2,
      establishmentMonths: 6,
      establishedIntervalDays: 7,
      litresPerWatering: 8,
      notes: `${AT_PLANTING} Keep soil moist but not soggy, especially during shoot season.`,
    },
    pruning: {
      timing: 'Late in the season, after new shoots have hardened.',
      techniques: [
        'Cut out culms older than 4–5 years at ground level.',
        'Remove dead and weak culms to keep the grove open.',
      ],
    },
    spacingMeters: 4,
    sunlight: 'full sun to partial shade',
  },
  {
    slug: 'cedar',
    identification: {
      leafShape: 'compound',
      leaves: 'Pinnate leaves with leathery, alternate leaflets.',
      bark: 'Grey-brown, scaly, fragrant when cut.',
      form: 'Tall forest tree with a straight bole and dense crown.',
      keyFeature: 'Cedar-like scent from cut bark and wood.',
    },
    soil: {
      preferred: 'Deep, moist, fertile forest soil',
      phRange: [5.5, 7.0],
      preparation: [
        'Keep or add leaf litter; it mimics the forest floor this species prefers.',
        'Provide light side shade in the first year.',
      ],
    },
    watering: {
      tidal: false,
      establishmentIntervalDays: 3,
      establishmentMonths: 4,
      establishedIntervalDays: 14,
      litresPerWatering: 5,
      notes: `${AT_PLANTING} Shade-tolerant seedlings dry out quickly in open sun.`,
    },
    pruning: {
      timing: 'Dry season.',
      techniques: ['Single the leader early.', 'Remove low branches gradually for a clear bole.'],
    },
    spacingMeters: 5,
    sunlight: 'full sun to partial shade',
  },
  {
    slug: 'pine',
    identification: {
      leafShape: 'needle',
      leaves: 'Long needles, 15–25 cm, in bundles of 2–3.',
      bark: 'Reddish-brown to grey, thick, in flat plates.',
      form: 'Conical crown with branches in whorls around a straight trunk.',
      keyFeature: 'Bundled long needles and woody cones.',
    },
    soil: {
      preferred: 'Well-drained sandy or gravelly soil; tolerates acidic soils',
      phRange: [4.5, 6.5],
      preparation: [
        'Do not lime; pines prefer acidic soil.',
        'Mix a handful of soil from beneath an established pine into the pit to supply root fungi.',
      ],
    },
    watering: {
      tidal: false,
      establishmentIntervalDays: 4,
      establishmentMonths: 3,
      establishedIntervalDays: 21,
      litresPerWatering: 4,
      notes: `${AT_PLANTING} Water at the base; keep needles dry.`,
    },
    pruning: {
      timing: 'Dry season, to limit resin loss and disease.',
      techniques: [
        'Remove lower whorls gradually to reduce fire ladders.',
        'Never cut the leader; pines rarely replace it.',
      ],
    },
    spacingMeters: 3,
    sunlight: 'full sun',
  },
  {
    slug: 'iroko',
    identification: {
      leafShape: 'broad',
      leaves: 'Large, oval, leathery leaves; young leaves are hairy and toothed.',
      bark: 'Grey to dark brown, rough; cut bark oozes white latex.',
      form: 'Very tall emergent tree with a straight trunk and small buttresses.',
      keyFeature: 'Milky white latex from a cut in the bark.',
    },
    soil: {
      preferred: 'Deep, well-drained, fertile soil',
      phRange: [5.5, 7.0],
      preparation: [
        'Plant in mixed stands rather than blocks to reduce gall-insect damage.',
        'Add compost and keep a wide weed-free circle.',
      ],
    },
    watering: {
      tidal: false,
      establishmentIntervalDays: 3,
      establishmentMonths: 4,
      establishedIntervalDays: 14,
      litresPerWatering: 5,
      notes: AT_PLANTING,
    },
    pruning: {
      timing: 'Dry season.',
      techniques: [
        'Remove galled shoots and burn them away from the plot.',
        'Single the leader in the first years.',
      ],
    },
    spacingMeters: 6,
    sunlight: 'full sun to partial shade',
  },
  {
    slug: 'shea',
    identification: {
      leafShape: 'broad',
      leaves: 'Long, oblong, leathery leaves with wavy edges, clustered at branch tips.',
      bark: 'Dark grey, thick, deeply cracked into squares; fire resistant.',
      form: 'Medium tree with a dense, rounded crown in savanna.',
      keyFeature: 'Corky, square-cracked bark and leaves bunched at twig ends.',
    },
    soil: {
      preferred: 'Well-drained savanna soils, sandy to loamy',
      phRange: [5.5, 7.5],
      preparation: [
        'Clear a wide firebreak around young trees.',
        'Mulch to protect shallow roots from heat.',
      ],
    },
    watering: {
      tidal: false,
      establishmentIntervalDays: 4,
      establishmentMonths: 3,
      establishedIntervalDays: 30,
      litresPerWatering: 3,
      notes: `${AT_PLANTING} Slow-growing; patience matters more than water.`,
    },
    pruning: {
      timing: 'After fruit harvest.',
      techniques: [
        'Remove only dead or parasitic mistletoe-infested branches.',
        'Avoid heavy pruning, which reduces fruiting.',
      ],
    },
    spacingMeters: 10,
    sunlight: 'full sun',
  },
  {
    slug: 'cashew',
    identification: {
      leafShape: 'broad',
      leaves: 'Oval, leathery, rounded at the tip, 10–20 cm long.',
      bark: 'Grey-brown, rough; sap can irritate skin.',
      form: 'Low, spreading evergreen with a wide crown.',
      keyFeature: 'Kidney-shaped nut hanging below a fleshy red or yellow apple.',
    },
    soil: {
      preferred: 'Deep, well-drained sandy soil',
      phRange: [5.0, 6.5],
      preparation: [
        'Avoid clay and shallow soils over rock.',
        'Plant at the start of the rains in a well-composted pit.',
      ],
    },
    watering: {
      tidal: false,
      establishmentIntervalDays: 3,
      establishmentMonths: 3,
      establishedIntervalDays: 21,
      litresPerWatering: 5,
      notes: `${AT_PLANTING} Stop watering in the flowering season so trees set fruit.`,
    },
    pruning: {
      timing: 'After harvest.',
      techniques: [
        'Form 3–4 main branches about 50 cm above ground.',
        'Remove low branches that touch the ground and water shoots in the centre.',
      ],
    },
    spacingMeters: 8,
    sunlight: 'full sun',
  },
  {
    slug: 'locust_bean',
    identification: {
      leafShape: 'compound',
      leaves: 'Large twice-pinnate leaves with many small, narrow leaflets.',
      bark: 'Grey-brown, thick and fissured.',
      form: 'Spreading, umbrella-shaped savanna tree.',
      keyFeature: 'Red ball-shaped flower heads and long brown pods with yellow pulp.',
    },
    soil: {
      preferred: 'Well-drained savanna soils; tolerates poor soils',
      phRange: [5.5, 7.5],
      preparation: [
        'Plant in half-moon basins on dry, sloping land.',
        'Protect from fire and grazing for the first 3 years.',
      ],
    },
    watering: {
      tidal: false,
      establishmentIntervalDays: 4,
      establishmentMonths: 3,
      establishedIntervalDays: 30,
      litresPerWatering: 3,
      notes: `${AT_PLANTING} Drought tolerant once established.`,
    },
    pruning: {
      timing: 'Dry season.',
      techniques: [
        'Lift low branches over crops gradually.',
        'Remove dead wood after the fruiting season.',
      ],
    },
    spacingMeters: 10,
    sunlight: 'full sun',
  },
];

export interface SpeciesHandbookEntry extends SpeciesPlantingGuide {
  name: string;
}

const warnedSlugs = new Set<string>();

function warnMissing(slug: string): void {
  if (warnedSlugs.has(slug)) return;
  warnedSlugs.add(slug);
  console.warn(`[planting-guide] No planting guide found for species "${slug}".`);
}

/** Planting guide for a species slug, or undefined (with a console warning). */
export function getPlantingGuide(slug: string): SpeciesPlantingGuide | undefined {
  const guide = SPECIES_PLANTING_GUIDES.find((entry) => entry.slug === slug);
  if (!guide) warnMissing(slug);
  return guide;
}

/** All guides joined with their display names, in catalogue order. */
export function getHandbookEntries(): SpeciesHandbookEntry[] {
  return TREE_SPECIES.flatMap((species) => {
    const guide = getPlantingGuide(species.slug);
    return guide ? [{ ...guide, name: species.name }] : [];
  });
}

/**
 * Recommended days between waterings for a tree of the given age.
 * Returns null for tidal species, which are never hand-watered.
 */
export function wateringIntervalDays(slug: string, monthsSincePlanting: number): number | null {
  const guide = getPlantingGuide(slug);
  if (!guide) return null;
  const { watering } = guide;
  if (watering.tidal) return null;
  if (!Number.isFinite(monthsSincePlanting) || monthsSincePlanting < 0) {
    console.warn(
      `[planting-guide] Invalid months since planting (${monthsSincePlanting}) for "${slug}"; using establishment schedule.`
    );
    return watering.establishmentIntervalDays;
  }
  return monthsSincePlanting < watering.establishmentMonths
    ? watering.establishmentIntervalDays
    : watering.establishedIntervalDays;
}

/** Case-insensitive search across name, slug and identification cues. */
export function searchHandbook(
  entries: readonly SpeciesHandbookEntry[],
  query: string
): SpeciesHandbookEntry[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [...entries];
  return entries.filter((entry) =>
    [
      entry.name,
      entry.slug,
      entry.identification.leaves,
      entry.identification.bark,
      entry.identification.form,
      entry.identification.keyFeature,
    ].some((text) => text.toLowerCase().includes(needle))
  );
}
