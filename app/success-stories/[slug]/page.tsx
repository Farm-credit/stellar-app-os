import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getSuccessStoryBySlug, getAllSuccessStories } from '@/lib/api/mock/successStories';
import type { SuccessStory } from '@/lib/types/success-story';

interface SuccessStoryPageProps {
  params: Promise<{ slug: string }>;
}

export function generateStaticParams() {
  const allStories = getAllSuccessStories();
  return allStories.map((story) => ({ slug: story.slug }));
}

export async function generateMetadata({ params }: SuccessStoryPageProps): Promise<Metadata> {
  const { slug } = await params;
  const story = await getSuccessStoryBySlug(slug);
  if (!story) {
    return {
      title: 'Success story not found | FarmCredit',
      description: 'The requested success story could not be found.',
    };
  }

  const title = `${story.title} | FarmCredit`;
  const canonicalPath = `/success-stories/${story.slug}`;
  return {
    title,
    description: story.sponsorQuote || story.title,
    alternates: {
      canonical: canonicalPath,
    },
    openGraph: {
      title,
      description: story.sponsorQuote || story.title,
      type: 'article',
      url: canonicalPath,
      images: story.afterImageUrl
        ? [
            {
              url: story.afterImageUrl,
              alt: `${story.title} after imagery`,
            },
          ]
        : undefined,
    },
  };
}

export default async function SuccessStoryPage({ params }: SuccessStoryPageProps) {
  const { slug } = await params;
  const story = await getSuccessStoryBySlug(slug);
  if (!story) {
    notFound();
  }

  const allStories = await getAllSuccessStories();
  const otherStories = allStories.filter((s) => s.slug !== slug);

  const schema = {
    '@context': 'https://schema.org',
    '@type': 'Article',
    headline: story.title,
    description: story.sponsorQuote || story.title,
    datePublished: story.createdAt,
    author: { '@type': 'Organization', name: 'FarmCredit' },
    about: story.region,
  };

  return (
    <main className="min-h-screen bg-background px-4 py-12 text-foreground sm:px-6 lg:px-8">
      <div className="max-w-2xl mx-auto">
        <h1 className="text-3xl font-bold tracking-tight mb-4">
          {story.title}
        </h1>
        <p className="text-lg text-gray-600 mb-6">
          {story.region} · {story.climate}
        </p>

        {/* Before/After images */}
        <div className="mb-8 rounded-lg overflow-hidden shadow-lg">
          <div className="grid grid-cols-2 gap-4">
            {story.beforeImageUrl && (
              <div>
                <h3 className="text-sm font-medium text-gray-500 uppercase mb-2">Before</h3>
                <Image
                  src={story.beforeImageUrl}
                  alt={`Before: ${story.title}`}
                  width={800}
                  height={400}
                  className="object-cover rounded-t-lg"
                  loading="lazy"
                />
              </div>
            )}
            {story.afterImageUrl && (
              <div>
                <h3 className="text-sm font-medium text-gray-500 uppercase mb-2">After</h3>
                <Image
                  src={story.afterImageUrl}
                  alt={`After: ${story.title}`}
                  width={800}
                  height={400}
                  className="object-cover rounded-b-lg"
                  loading="lazy"
                />
              </div>
            )}
          </div>
        </div>

        {/* Sponsor quote */}
        {story.sponsorQuote && (
          <blockquote className="mt-8 pl-8 border-l-4 border-stellar-green/30 bg-stellar-green/5 p-4 rounded-lg text-gray-700 fontitalic">
            <p>{story.sponsorQuote}</p>
            {story.sponsorName && (
              <footer className="text-right mt-2 text-sm text-gray-500">
                — {story.sponsorName}
              </footer>
            )}
          </blockquote>
        )}

        {/* Impact metrics */}
        <div className="mt-6 grid grid-cols-2 gap-4">
          <div>
            <p className="text-sm text-gray-500">Trees Planted</p>
            <p className="text-3xl font-bold text-green-600">{story.impactTrees.toLocaleString()}</p>
          </div>
          <div>
            <p className="text-sm text-gray-500">CO₂ Offset</p>
            <p className="text-3xl font-bold text-blue-600">{story.impactCo2.toFixed(1)} t</p>
          </div>
        </div>

        {/* Related stories */}
        <section className="mt-10">
          <h2 className="text-xl font-bold text-gray-900 mb-4">Related Stories</h2>
          <div className="grid grid-cols-2 gap-4">
            {otherStories.slice(0, 3).map((s) => (
              <div
                key={s.slug}
                className="group hover:text-stellar-blue transition-colors"
              >
                <h3 className="text-sm font-medium truncate">
                  {s.title}
                </h3>
                <p className="text-xs text-gray-500 mt-1">
                  {s.region} · {s.species}
                </p>
              </div>
            ))}
          </div>
        </section>
      </div>
    </main>
  );
}
