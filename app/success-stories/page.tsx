import type { Metadata } from 'next';
import { SuccessStoriesGrid } from '@/components/success-stories/SuccessStoriesGrid';

export const metadata: Metadata = {
  title: 'Success Stories | FarmCredit',
  description:
    'Curated success stories showcasing completed reforestation projects with before/after imagery, sponsor testimonials, and measured impact data.',
  alternates: {
    canonical: '/success-stories',
  },
  openGraph: {
    title: 'Success Stories | FarmCredit',
    description:
      'Real reforestation projects with measurable impact: before/after photos, sponsor quotes, and verified environmental outcomes.',
    type: 'website',
    url: '/success-stories',
  },
};

export default function SuccessStoriesPage() {
  return (
    <main className="min-h-screen bg-background text-foreground">
      <SuccessStoriesGrid limit={6} />
    </main>
  );
}
