/**
 * POST /api/admin/forest-newsletters/preview (#1703)
 * Renders unsaved CMS content as the email a sponsor would receive, with a
 * sample personalised "Your trees" section.
 */
import { NextResponse } from 'next/server';
import { isAdminRequest } from '@/lib/auth/admin';
import { buildForestHealthNewsletterEmail } from '@/lib/newsletter/forest-health/email';
import { forbidden, invalid, NO_STORE } from '@/lib/newsletter/forest-health/http';
import { newsletterContentSchema } from '@/lib/newsletter/forest-health/schema';
import type { SponsorTreeSummary } from '@/lib/newsletter/forest-health/schema';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const SAMPLE_TREES: SponsorTreeSummary = {
  totalTrees: 3,
  updates: [
    {
      treeRef: 'HRV-2026-0142',
      species: 'Mangrove',
      region: 'Lagos, Nigeria',
      headline: 'Verified this month',
      heightCm: 64,
      photoUrl: null,
    },
    {
      treeRef: 'HRV-2026-0087',
      species: 'Teak',
      region: 'Kano, Nigeria',
      headline: 'New field check-in this month',
      heightCm: 118,
      photoUrl: null,
    },
    {
      treeRef: 'HRV-2025-0311',
      species: 'Moringa',
      region: 'Kaduna, Nigeria',
      headline: 'Growing — last checked in October 2026',
      heightCm: 210,
      photoUrl: null,
    },
  ],
};

export async function POST(request: Request) {
  if (!(await isAdminRequest())) return forbidden();
  const parsed = newsletterContentSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return invalid(parsed.error);
  const site = process.env.NEXT_PUBLIC_APP_URL ?? 'https://farmcredit.app';
  const email = buildForestHealthNewsletterEmail(parsed.data, SAMPLE_TREES, {
    dashboardUrl: `${site}/sponsor`,
    preferencesUrl: `${site}/settings`,
    unsubscribeUrl: `${site}/api/newsletter/unsubscribe`,
  });
  return NextResponse.json(email, { headers: NO_STORE });
}
