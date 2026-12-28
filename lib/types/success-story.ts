/**
 * Typed model for curated success stories showcasing completed reforestation projects.
 *
 * Each story features:
 * - Before/after imagery
 * - Sponsor testimonial/quote
 * - Measured impact data (trees planted, CO2 offset)
 * - Region and species information
 *
 * Editorial team curates stories quarterly. Stories are linked from the project
 * page and platform homepage.
 */

export interface SuccessStory {
  id: string;
  slug: string;
  title: string;
  region: string;
  climate: string;
  species: string;
  impactTrees: number;
  impactCo2: number; // in tonnes of CO2 equivalent
  beforeImageUrl?: string;
  afterImageUrl?: string;
  sponsorQuote?: string;
  sponsorName?: string;
  sponsorshipAmount?: number; // in USD cents
  status: 'active' | 'archived';
  createdAt: string; // ISO-8601
  updatedAt: string; // ISO-8601
}

/** A curated set of success stories for display on the homepage. */
export interface SuccessStoriesFeatured {
  stories: SuccessStory[];
  /** Limit number of stories shown on homepage. */
  limit?: number;
}

/** Filters for browsing success stories. */
export interface SuccessStoryFilter {
  /** `all` or a region name (e.g. "Sub-Saharan Africa"). */
  region: string;
  /** `all` or a climate type (e.g. "Tropical"). */
  climate: string;
}

/** Summary statistics for success stories. */
export interface SuccessStorySummary {
  totalStories: number;
  totalTreesPlanted: number;
  totalCo2OffsetTonnes: number;
  activeStories: number;
  regionsCovered: string[];
}

/** Available regions for filtering. */
export const SUCCESS_STORY_REGIONS = [
  'All Regions',
  'Sub-Saharan Africa',
  'Latin America',
  'South East Asia',
  'Middle East',
] as const;

export type SuccessStoryRegion = typeof SUCCESS_STORY_REGIONS[number];

/** Available climate types for filtering. */
export const SUCCESS_STORY_CLIMATES = [
  'All Climates',
  'Tropical',
  'Arid',
  'Temperate',
  'Boreal',
] as const;

export type SuccessStoryClimate = typeof SUCCESS_STORY_CLIMATES[number];
