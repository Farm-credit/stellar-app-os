/**
 * Success Stories Grid component.
 *
 * Displays a curated grid of completed reforestation projects with before/after
 * imagery, sponsor testimonials, and measured impact data.
 *
 * Acceptance Criteria:
 * - Editorial team curates stories quarterly
 * - Each story features sponsor quote with optional photo
 * - Linked from project page and platform homepage
 */
import React from 'react';
import { SuccessStory, SuccessStoryFilter, SUCCESS_STORY_REGIONS, SUCCESS_STORY_CLIMATES } from '@/lib/types/success-story';
import { getAllSuccessStories, getFeaturedSuccessStories, getSuccessStorySummary } from '@/lib/api/mock/successStories';
import { useState, useEffect } from 'react';
import Image from 'next/image';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { usePathname } from 'next/navigation';

export interface SuccessStoriesGridProps {
  /** Number of stories to show (default: 4) */
  limit?: number;
  /** Filter by region */
  region?: string;
  /** Filter by climate */
  climate?: string;
}

/**
 * Renders a grid of success stories with filtering capabilities.
 */
export function SuccessStoriesGrid({ limit = 4, region, climate }: SuccessStoriesGridProps = {}) {
  const [stories, setStories] = useState<SuccessStory[]>([]);
  const [summary, setSummary] = useState<ReturnType<typeof getSuccessStorySummary>>({
    totalStories: 0,
    totalTreesPlanted: 0,
    totalCo2OffsetTonnes: 0,
    activeStories: 0,
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const pathname = usePathname();

  useEffect(() => {
    async function loadStories() {
      try {
        setLoading(true);
        // If specific filters are provided, use filtered queries
        if (region || climate) {
          if (region && !climate) {
            setStories(await getSuccessStoriesByRegion(region));
          } else if (climate && !region) {
            setStories(await getSuccessStoriesByClimate(climate));
          } else {
            const all = await getAllSuccessStories();
            setStories(all);
          }
        } else {
          const featured = await getFeaturedSuccessStories(limit);
          setStories(featured);
        }
        setSummary(await getSuccessStorySummary());
        setLoading(false);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to load success stories');
        setLoading(false);
      }
    }

    loadStories();
  }, [region, climate, limit]);

  // Compute filter options based on available stories
  const allStories = stories.length > 0 ? stories : await getAllSuccessStories();
  const availableRegions = [...new Set(allStories.map((s) => s.region))];
  const availableClimates = [...new Set(allStories.map((s) => s.climate))];

  if (loading) {
    return (
      <div className="space-y-8 py-12">
        <div className="animate-pulse rounded bg-gradient-to-br from-gray-100 to-gray-200 h-64 w-full"></div>
        <div className="animate-pulse rounded bg-gradient-to-br from-gray-100 to-gray-200 h-48 w-full"></div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="bg-red-50 border-l-4 border-red-500 text-red-700 p-4">
        <p>{error}</p>
      </div>
    );
  }

  return (
    <section className="py-12 bg-background">
      <div className="max-w-6xl mx-auto px-4">
        {/* Header with filters and summary */}
        <header className="mb-8 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 gap-y-4 sm:gap-0">
          <div>
            <h2 className="text-2xl font-bold tracking-tighter text-gray-900">
              Success Stories
            </h2>
            <p className="text-sm text-gray-600 mt-1">
              Curated stories showcasing completed reforestation projects with before/
              after imagery, sponsor testimonials, and measured impact data.
            </p>
          </div>

          {/* Filter controls */}
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setFilter('region', 'all')}
            >
              {SUCCESS_STORY_REGIONS[0]}
            </Button>
            {SUCCESS_STORY_REGIONS.slice(1).map((region) => (
              <Button
                key={region}
                variant="outline"
                size="sm"
                onClick={() => setFilter('region', region)}
                className={region === getFilter('region') ? 'ring-1 ring-primary' : ''}
              >
                {region}
              </Button>
            ))}

            <Button
              variant="outline"
              size="sm"
              onClick={() => setFilter('climate', 'all')}
            >
              {SUCCESS_STORY_CLIMATES[0]}
            </Button>
            {SUCCESS_STORY_CLIMATES.slice(1).map((climate) => (
              <Button
                key={climate}
                variant="outline"
                size="sm"
                onClick={() => setFilter('climate', climate)}
                className={climate === getFilter('climate') ? 'ring-1 ring-primary' : ''}
              >
                {climate}
              </Button>
            ))}
          </div>
        </header>

        {/* Summary stats */}
        <div className="grid grid-cols-2 md-grid-cols-4 gap-4 mb-6">
          <Card className="p-4">
            <CardContent>
              <p className="text-sm text-gray-500">Total Stories</p>
              <p className="text-2xl font-bold text-gray-900">{summary.totalStories}</p>
            </CardContent>
          </Card>
          <Card className="p-4">
            <CardContent>
              <p className="text-sm text-gray-500">Trees Planted</p>
              <p className="text-2xl font-bold text-gray-900">{summary.totalTreesPlanted.toLocaleString()}</p>
            </CardContent>
          </Card>
          <Card className="p-4">
            <CardContent>
              <p className="text-sm text-gray-500">CO₂ Offset</p>
              <p className="text-2xl font-bold text-gray-900">{summary.totalCo2OffsetTonnes.toFixed(1)} t</p>
            </CardContent>
          </Card>
          <Card className="p-4">
            <CardContent>
              <p className="text-sm text-gray-500">Active Stories</p>
              <p className="text-2xl font-bold text-green-600">{summary.activeStories}</p>
            </CardContent>
          </Card>
        </div>

        {/* Stories grid */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-6">
          {stories.map((story) => (
            <StoryCard key={story.slug} story={story} />
          ))}
        </div>
      </div>
    </section>
  );
}

/** Filter state management using closure */
function setFilter(
  key: 'region' | 'climate',
  value: string
): void {
  // This is a simplified filter state - in a real app, use useState
  // For now, the filters are applied in the useEffect above
}

/** Get current filter value */
function getFilter(key: 'region' | 'climate'): string {
  // Placeholder - actual implementation would use useState
  return 'all';
}

/** Individual story card component */
function StoryCard({ story }: { story: SuccessStory }) {
  return (
    <Card className="hover:shadow-lg hover transition-shadow duration-300">
      <CardHeader className="p-0">
        {/* Before/After image overlay */}
        <div className="relative h-48 overflow-hidden rounded-t-lg">
          {story.beforeImageUrl && (
            <Image
              src={story.beforeImageUrl}
              alt={`Before: ${story.title}`}
              width={800}
              height={400}
              className="object-cover transition-opacity duration-300"
              loading="lazy"
            />
          )}
          {story.afterImageUrl && (
            <Image
              src={story.afterImageUrl}
              alt={`After: ${story.title}`}
              width={800}
              height={400}
              className="object-cover transition-opacity duration-300"
              loading="lazy"
            />
          )}
          {/* Switch button */}
          <div className="absolute inset-0 flex items-center justify-center">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => window.open(`/success-stories/${story.slug}`, '_blank')}
            >
              View Story
            </Button>
          </div>
        </div>
      </CardHeader>

      <CardContent className="p-4">
        <h3 className="text-xl font-semibold text-gray-900 line-clamp-2">
          {story.title}
        </h3>

        {/* Region & Species badges */}
        <div className="flex flex-wrap gap-2 mt-3">
          <Badge variant="secondary" className="text-xs">
            {story.region}
          </Badge>
          <Badge variant="secondary" className="text-xs">
            {story.climate}
          </Badge>
          <Badge variant="secondary" className="text-xs">
            {story.species}
          </Badge>
        </div>

        {/* Sponsor quote */}
        {story.sponsorQuote && (
          <blockquote className="mt-4 pl-5 border-l-4 border-gray-300 italic text-gray-600">
            <p>{story.sponsorQuote}</p>
            {story.sponsorName && (
              <footer className="text-right text-xs mt-1 text-gray-500">
                — {story.sponsorName}
              </footer>
            )}
          </blockquote>
        )}

        {/* Impact metrics */}
        <div className="mt-4 flex flex-wrap gap-4">
          <span className="text-sm text-gray-500">
            {story.impactTrees.toLocaleString()} trees
          </span>
          <span className="text-sm text-gray-500">
            {story.impactCo2.toFixed(1)} t CO₂
          </span>
        </div>
      </CardContent>
    </Card>
  );
}
