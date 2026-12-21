import { TREE_SPECIES } from '@/lib/constants/species';

/**
 * Canonical species-to-3D-model resolution for the WebAR viewer (Issue #1668).
 *
 * Strictly derived from the approved canonical `TREE_SPECIES` catalogue
 * (15 species). Does not define extra species, fabricate asset files, or
 * invent external URLs.
 */

export const AR_MODEL_BASE_PATH = '/models';

/**
 * Canonical species slugs that currently have verified, licensed `.glb` and
 * `.usdz` files present under `public/models/`.
 *
 * Empty until real licensed 3D assets are added to the repository.
 */
export const AVAILABLE_AR_MODEL_SLUGS: ReadonlySet<string> = new Set<string>();

export interface ARSpeciesModelSpec {
  /** Canonical `species_catalogue.slug` value. */
  slug: string;
  /** Canonical display name from `TREE_SPECIES`. */
  name: string;
  /** Expected glTF binary path for Android/WebXR/Scene Viewer. */
  glbUrl: string;
  /** Expected USDZ path for iOS Safari AR Quick Look. */
  usdzUrl: string;
  /** True only when the licensed asset is confirmed available. */
  available: boolean;
}

export type ARRenderMode = 'model-3d' | 'svg-fallback';

export interface ARModelResolution {
  mode: ARRenderMode;
  spec: ARSpeciesModelSpec | null;
}

/**
 * Resolves a species display name or slug to its canonical slug.
 * Returns `null` for unknown or unapproved species.
 */
export function resolveSpeciesSlug(speciesOrSlug: string): string | null {
  const query = speciesOrSlug.trim().toLowerCase();
  if (!query) return null;

  const match = TREE_SPECIES.find(
    (entry) => entry.slug.toLowerCase() === query || entry.name.toLowerCase() === query
  );

  return match ? match.slug : null;
}

/**
 * Builds the expected asset specification for a canonical species.
 * Returns `null` for unknown species.
 */
export function getARModelSpec(
  speciesOrSlug: string,
  availableSlugs: ReadonlySet<string> = AVAILABLE_AR_MODEL_SLUGS
): ARSpeciesModelSpec | null {
  const query = speciesOrSlug.trim().toLowerCase();
  if (!query) return null;

  const entry = TREE_SPECIES.find(
    (item) => item.slug.toLowerCase() === query || item.name.toLowerCase() === query
  );
  if (!entry) return null;

  return {
    slug: entry.slug,
    name: entry.name,
    glbUrl: `${AR_MODEL_BASE_PATH}/${entry.slug}.glb`,
    usdzUrl: `${AR_MODEL_BASE_PATH}/${entry.slug}.usdz`,
    available: availableSlugs.has(entry.slug),
  };
}

/** Returns asset specifications for all canonical species (currently 15). */
export function getCanonicalARModelSpecs(
  availableSlugs: ReadonlySet<string> = AVAILABLE_AR_MODEL_SLUGS
): ARSpeciesModelSpec[] {
  return TREE_SPECIES.map((entry) => ({
    slug: entry.slug,
    name: entry.name,
    glbUrl: `${AR_MODEL_BASE_PATH}/${entry.slug}.glb`,
    usdzUrl: `${AR_MODEL_BASE_PATH}/${entry.slug}.usdz`,
    available: availableSlugs.has(entry.slug),
  }));
}

/**
 * Returns whether a real 3D model is confirmed available for the given species.
 */
export function hasAvailableARModel(
  speciesOrSlug: string,
  availableSlugs: ReadonlySet<string> = AVAILABLE_AR_MODEL_SLUGS
): boolean {
  const spec = getARModelSpec(speciesOrSlug, availableSlugs);
  return Boolean(spec?.available);
}

/**
 * Decides whether the viewer should mount a 3D model or fall back to the
 * existing SVG tree silhouette.
 */
export function resolveARRenderMode(
  speciesOrSlug: string,
  options?: { availableSlugs?: ReadonlySet<string> }
): ARModelResolution {
  const spec = getARModelSpec(speciesOrSlug, options?.availableSlugs);
  if (!spec || !spec.available) {
    return { mode: 'svg-fallback', spec };
  }
  return { mode: 'model-3d', spec };
}
