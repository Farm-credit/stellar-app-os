import { render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import FarmerStoryPage, { generateMetadata, generateStaticParams } from '../page';
import { farmerSuccessStories } from '@/lib/api/mock/farmerSuccessStories';
import { formatUsdcAmount } from '@/lib/utils/farmerSuccessStoryStats';

const mockNotFound = vi.fn();
vi.mock('next/navigation', () => ({
  notFound: () => {
    mockNotFound();
    throw new Error('NEXT_NOT_FOUND');
  },
}));

const featuredStory = farmerSuccessStories.find((story) => story.featured);
if (!featuredStory) {
  throw new Error('Fixture is missing a featured farmer success story');
}

function renderStoryPage(slug: string) {
  return FarmerStoryPage({ params: Promise.resolve({ slug }) });
}

describe('Farmer success story case-study page (/success-stories/[slug])', () => {
  beforeEach(() => {
    mockNotFound.mockClear();
  });

  it('pre-renders a static param for every case study', () => {
    expect(generateStaticParams()).toEqual(
      farmerSuccessStories.map((story) => ({ slug: story.slug }))
    );
  });

  it('builds story-specific metadata with a canonical URL', async () => {
    const metadata = await generateMetadata({
      params: Promise.resolve({ slug: featuredStory.slug }),
    });

    expect(metadata.title).toContain(featuredStory.farmerName);
    expect(metadata.description).toBe(featuredStory.summary);
    expect(metadata.alternates?.canonical).toBe(`/success-stories/${featuredStory.slug}`);
    expect(metadata.openGraph).toMatchObject({
      type: 'article',
      description: featuredStory.summary,
      url: `/success-stories/${featuredStory.slug}`,
    });
  });

  it('falls back to a not-found title for an unknown slug', async () => {
    const metadata = await generateMetadata({
      params: Promise.resolve({ slug: 'does-not-exist' }),
    });

    expect(metadata.title).toBe('Case study not found | FarmCredit');
    expect(metadata.description).toMatch(/could not be found/i);
  });

  it('renders the income, land and environmental outcomes for the story', async () => {
    render(await renderStoryPage(featuredStory.slug));

    expect(
      screen.getByRole('heading', { level: 1, name: featuredStory.headline })
    ).toBeInTheDocument();
    expect(screen.getByText(formatUsdcAmount(featuredStory.incomeEarned.totalUsdc))).toBeVisible();
    expect(
      screen.getByText(
        `${featuredStory.landTransformation.survivalRatePercent}% survived first verification`
      )
    ).toBeVisible();
    expect(
      screen.getByText(`${featuredStory.environmentalImpact.nativeSpeciesCount} native species`)
    ).toBeVisible();
  });

  it('exposes the case study as Article structured data', async () => {
    const { container } = render(await renderStoryPage(featuredStory.slug));

    const script = container.querySelector('script[type="application/ld+json"]');
    expect(script).not.toBeNull();

    const schema = JSON.parse(script?.textContent ?? '{}');
    expect(schema).toMatchObject({
      '@type': 'Article',
      headline: featuredStory.headline,
      description: featuredStory.summary,
      datePublished: featuredStory.storyDate,
      author: { '@type': 'Person', name: featuredStory.farmerName },
    });
  });

  it('lists up to three related case studies, preferring the same project type', async () => {
    render(await renderStoryPage(featuredStory.slug));

    const relatedSection = screen.getByRole('heading', { name: /more case studies/i })
      .parentElement as HTMLElement;
    const links = within(relatedSection).getAllByRole('link');

    const expected = farmerSuccessStories
      .filter((story) => story.id !== featuredStory.id)
      .sort((a, b) => {
        const aMatches = a.projectType === featuredStory.projectType ? 0 : 1;
        const bMatches = b.projectType === featuredStory.projectType ? 0 : 1;
        return aMatches - bMatches;
      })
      .slice(0, 3)
      .map((story) => `/success-stories/${story.slug}`);

    expect(links.map((link) => link.getAttribute('href'))).toEqual(expected);
    expect(links.map((link) => link.getAttribute('href'))).not.toContain(
      `/success-stories/${featuredStory.slug}`
    );
  });

  it('triggers notFound() for an unknown slug', async () => {
    await expect(renderStoryPage('does-not-exist')).rejects.toThrow('NEXT_NOT_FOUND');

    expect(mockNotFound).toHaveBeenCalledTimes(1);
  });
});
