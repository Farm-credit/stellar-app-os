import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { Progress } from '@/components/ui/progress';
import { CHARITY_CAMPAIGNS, getCharityCampaign } from '@/lib/charity/data';
import { getProgressPercent, getRemainingMatchBalance } from '@/lib/campaigns/data';

export function generateStaticParams() {
  return CHARITY_CAMPAIGNS.map((campaign) => ({ slug: campaign.slug }));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const campaign = getCharityCampaign(slug);
  return {
    title: campaign ? `${campaign.coBrandedTitle} | Charity partnership` : 'Campaign not found',
  };
}

/**
 * Co-branded fundraising campaign page for a charity/NGO partner (#1705).
 * Shows the charity logo and code alongside campaign progress and exposes the
 * shared impact report for both parties.
 */
export default async function CharityCampaignPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const campaign = getCharityCampaign(slug);
  if (!campaign) notFound();

  const planted = Math.max(0, campaign.treesTarget - campaign.treesRemaining);
  const progress = getProgressPercent(campaign);
  const matchRemaining = getRemainingMatchBalance(campaign);
  const reportHref = `/api/charity/impact-report?campaign=${encodeURIComponent(campaign.slug)}`;

  return (
    <main className="mx-auto max-w-4xl space-y-8 px-4 py-10">
      <header className="space-y-4">
        <div className="flex flex-wrap items-center gap-4 rounded-xl border border-border bg-card p-4 shadow-sm">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={campaign.charityLogoUrl}
            alt={`${campaign.charityName} logo`}
            className="h-14 w-14 rounded-full object-contain"
            data-testid="charity-logo"
          />
          <div className="flex-1">
            <p className="text-xs uppercase tracking-wide text-muted-foreground">
              Co-branded campaign
            </p>
            <p className="text-lg font-semibold">{campaign.charityName} × Farm-credit</p>
            <p className="text-sm text-muted-foreground">
              Charity code:{' '}
              <span className="font-mono font-semibold text-foreground">
                {campaign.charityCode}
              </span>
            </p>
          </div>
          <Badge variant="outline">Charity partner</Badge>
        </div>

        <div>
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="secondary">{campaign.ecosystem}</Badge>
            <Badge variant="outline">{campaign.quarter}</Badge>
          </div>
          <h1 className="mt-2 text-3xl font-bold md:text-4xl">{campaign.title}</h1>
          <p className="mt-2 text-lg text-muted-foreground">{campaign.coBrandedTitle}</p>
          <p className="mt-2 text-sm text-muted-foreground">{campaign.location}</p>
          <p className="mt-3 text-muted-foreground">{campaign.description}</p>
        </div>
      </header>

      <Card className="space-y-4 p-6">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-lg font-semibold">Campaign progress</h2>
          <span className="text-sm text-muted-foreground">{progress}% funded</span>
        </div>
        <Progress value={progress} className="h-4" />
        <dl className="grid grid-cols-2 gap-4 text-sm sm:grid-cols-4">
          <div>
            <dt className="text-muted-foreground">Trees planted</dt>
            <dd className="text-xl font-bold">{planted.toLocaleString()}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Trees remaining</dt>
            <dd className="text-xl font-bold">{campaign.treesRemaining.toLocaleString()}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Trees target</dt>
            <dd className="text-xl font-bold">{campaign.treesTarget.toLocaleString()}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Match remaining</dt>
            <dd className="text-xl font-bold">${matchRemaining.toLocaleString()}</dd>
          </div>
        </dl>
        <p className="text-sm text-muted-foreground">
          Funds raised:{' '}
          <strong className="text-foreground">${campaign.raised.toLocaleString()}</strong> ·
          Deadline: {campaign.deadline.slice(0, 10)}
        </p>
      </Card>

      <Card className="space-y-3 p-6">
        <h2 className="text-lg font-semibold">
          Fundraise with charity code {campaign.charityCode}
        </h2>
        <p className="text-sm text-muted-foreground">
          Share the code <span className="font-mono font-semibold">{campaign.charityCode}</span>{' '}
          with supporters. Every checkout that uses the code attributes a share of the contribution
          to {campaign.charityName}.
        </p>
        <div className="flex flex-wrap gap-3">
          <Link
            href={`/campaigns/${campaign.slug}`}
            className="inline-flex items-center rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700"
          >
            Support this campaign
          </Link>
          <a
            href={reportHref}
            download
            className="inline-flex items-center rounded-lg border border-emerald-600 px-4 py-2 text-sm font-semibold text-emerald-700 hover:bg-emerald-50"
          >
            Download shared impact report
          </a>
          <Link
            href="/charity"
            className="inline-flex items-center rounded-lg border border-border px-4 py-2 text-sm font-semibold hover:bg-muted"
          >
            Charity partnership portal
          </Link>
        </div>
      </Card>
    </main>
  );
}
