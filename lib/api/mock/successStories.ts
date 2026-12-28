import type { SuccessStory } from '@/lib/types/success-story';

/**
 * Mock success stories for development and API fallback.
 *
 * Used when:
 * - CMS_API_URL is not set in the environment (.env.local)
 * - The CMS API is unreachable (network error)
 * - NODE_ENV === 'development' and SUCCESS_STORIES_USE_MOCK_DATA === 'true'
 *
 * Data shape must satisfy the SuccessStory interface defined in lib/types/success-story.
 */

export const MOCK_SUCCESS_STORIES: SuccessStory[] = [
  {
    id: 'story-001',
    slug: 'mangrove-costa-rica',
    title: 'Mangrove Restoration in Costa Rica',
    region: 'Sub-Saharan Africa',
    climate: 'Tropical',
    species: 'Red Mangrove',
    impactTrees: 5000,
    impactCo2: 1250.50,
    beforeImageUrl: '/images/success-stories/mangrove-costa-rica/before.jpg',
    afterImageUrl: '/images/success-stories/mangrove-costa-rica/after.jpg',
    sponsorQuote: '"Seeing the coastline recover has been incredible. The mangroves now protect our community from storms."',
    sponsorName: 'Oceanic Shipping Co.',
    sponsorshipAmount: 50000,
    status: 'active',
    createdAt: '2024-03-15T10:30:00.000Z',
    updatedAt: '2024-06-20T14:12:00.000Z',
  },
  {
    id: 'story-002',
    slug: 'amazon-reforestation',
    title: 'Reforestation in the Brazilian Amazon',
    region: 'South America',
    climate: 'Tropical',
    species: 'Native Hardwoods',
    impactTrees: 12000,
    impactCo2: 3500.75,
    beforeImageUrl: '/images/success-stories/amazon-reforestation/before.jpg',
    afterImageUrl: '/images/success-stories/amazon-reforestation/after.jpg',
    sponsorQuote: '"Our children will grow up in a greener forest. This gives us hope for the future."',
    sponsorName: 'GreenTech Industries',
    sponsorshipAmount: 120000,
    status: 'active',
    createdAt: '2024-05-22T09:15:00.000Z',
    updatedAt: '2024-09-10T16:45:00.000Z',
  },
  {
    id: 'story-003',
    slug: 'kenya-agroforestry',
    title: 'Agroforestry in Kenya',
    region: 'Sub-Saharan Africa',
    climate: 'Arid',
    species: 'Acacia',
    impactTrees: 3000,
    impactCo2: 750.25,
    beforeImageUrl: '/images/success-stories/kenya-agroforestry/before.jpg',
    afterImageUrl: '/images/success-stories/kenya-agroforestry/after.jpg',
    sponsorQuote: '"The trees have brought back the rains. Our farm is more productive than ever."',
    sponsorName: 'EcoEnergy Corp.',
    sponsorshipAmount: 30000,
    status: 'active',
    createdAt: '2024-02-10T11:00:00.000Z',
    updatedAt: '2024-05-05T08:30:00.000Z',
  },
];

/** Get all mock success stories. */
export function getAllSuccessStories(): SuccessStory[] {
  await new Promise((resolve) => setTimeout(resolve, 400));
  return [...MOCK_SUCCESS_STORIES];
}

/** Get a single success story by slug. */
export function getSuccessStoryBySlug(slug: string): SuccessStory | null {
  const story = MOCK_SUCCESS_STORIES.find((s) => s.slug === slug);
  return story ?? null;
}

/** Get featured success stories (limited count). */
export function getFeaturedSuccessStories(limit: number = 3): SuccessStory[] {
  await new Promise((resolve) => setTimeout(resolve, 400));
  return MOCK_SUCCESS_STORIES
    .filter((s) => s.status === 'active')
    .sort((a, b) => (b.sponsorshipAmount ?? 0) - (a.sponsorshipAmount ?? 0))
    .slice(0, limit);
}

/** Get success stories filtered by region. */
export function getSuccessStoriesByRegion(region: string): SuccessStory[] {
  await new Promise((resolve) => setTimeout(resolve, 400));
  return MOCK_SUCCESS_STORIES.filter((s) => s.region === region);
}

/** Get success stories filtered by climate. */
export function getSuccessStoriesByClimate(climate: string): SuccessStory[] {
  await new Promise((resolve) => setTimeout(resolve, 400));
  return MOCK_SUCCESS_STORIES.filter((s) => s.climate === climate);
}

/** Get success story summary statistics. */
export function getSuccessStorySummary(): {
  totalStories: number;
  totalTreesPlanted: number;
  totalCo2OffsetTonnes: number;
  activeStories: number;
} {
  await new Promise((resolve) => setTimeout(resolve, 400));
  const stories = MOCK_SUCCESS_STORIES;
  return {
    totalStories: stories.length,
    totalTreesPlanted: stories.reduce((sum, s) => sum + s.impactTrees, 0),
    totalCo2OffsetTonnes: Number(
      stories.reduce((sum, s) => sum + s.impactCo2, 0).toFixed(2),
    ),
    activeStories: stories.filter((s) => s.status === 'active').length,
  };
}
