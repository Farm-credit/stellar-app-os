'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { CHARITY_CAMPAIGNS } from '@/lib/charity/data';
import type { OnboardingProgress } from '@/lib/charity/onboarding';

interface CharityApplicationView {
  id: string;
  organizationName: string;
  contactName?: string;
  contactEmail: string;
  registrationNumber: string;
  country?: string;
  mission: string;
  status: 'pending' | 'approved' | 'rejected';
  completedSteps: number;
  charityCode?: string;
  logoUrl?: string;
  createdAt: string;
  onboarding: OnboardingProgress;
}

const STATUS_LABEL: Record<CharityApplicationView['status'], string> = {
  pending: 'Pending review',
  approved: 'Approved',
  rejected: 'Not approved',
};

function readStoredApplicationId(): string | null {
  try {
    return window.localStorage.getItem('charityApplicationId');
  } catch {
    return null;
  }
}

/**
 * Charity partner dashboard (#1705): tracks an application through the
 * onboarding flow and links to co-branded campaigns and shared impact reports.
 */
export default function CharityDashboardPage() {
  const [application, setApplication] = useState<CharityApplicationView | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;

    async function load() {
      try {
        const response = await fetch('/api/charity/partners', { cache: 'no-store' });
        if (!response.ok) throw new Error('Unable to load applications.');
        const data = (await response.json()) as { applications?: CharityApplicationView[] };
        const applications = data.applications ?? [];
        const params = new URLSearchParams(window.location.search);
        const preferredId =
          params.get('applicationId') ?? params.get('id') ?? readStoredApplicationId();
        const selected = preferredId
          ? (applications.find((item) => item.id === preferredId) ?? null)
          : (applications[applications.length - 1] ?? null);
        if (active) setApplication(selected);
      } catch (err) {
        if (active) {
          setError(err instanceof Error ? err.message : 'Unable to load applications.');
        }
      } finally {
        if (active) setLoading(false);
      }
    }

    void load();
    return () => {
      active = false;
    };
  }, []);

  return (
    <main className="mx-auto max-w-4xl space-y-8 px-4 py-10">
      <header className="space-y-2">
        <p className="text-sm font-semibold uppercase tracking-wider text-emerald-700">
          Charity &amp; NGO partnership
        </p>
        <h1 className="text-3xl font-bold">Partner dashboard</h1>
        <p className="text-muted-foreground">
          Track your application, onboarding steps, charity code and co-branded campaigns.
        </p>
      </header>

      {loading ? (
        <Card className="p-6 text-sm text-muted-foreground">Loading your application…</Card>
      ) : error ? (
        <Card className="p-6 text-sm text-red-700">{error}</Card>
      ) : !application ? (
        <Card className="space-y-3 p-6">
          <h2 className="text-lg font-semibold">No application found yet</h2>
          <p className="text-sm text-muted-foreground">
            Submit a partner application to start the onboarding flow.
          </p>
          <Link
            href="/charity#apply"
            className="inline-flex items-center rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700"
          >
            Apply to partner
          </Link>
        </Card>
      ) : (
        <>
          <Card className="space-y-4 p-6">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-xl font-semibold">{application.organizationName}</h2>
                <p className="text-sm text-muted-foreground">
                  {application.contactEmail} · Application {application.id}
                </p>
              </div>
              <Badge
                variant={
                  application.status === 'approved'
                    ? 'default'
                    : application.status === 'rejected'
                      ? 'destructive'
                      : 'secondary'
                }
              >
                {STATUS_LABEL[application.status]}
              </Badge>
            </div>

            {application.charityCode ? (
              <p className="rounded-lg bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
                Your charity code:{' '}
                <span className="font-mono font-semibold">{application.charityCode}</span>
              </p>
            ) : null}

            <div>
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
                  Onboarding progress
                </h3>
                <span className="text-xs text-muted-foreground">
                  {application.onboarding.completedSteps} of {application.onboarding.totalSteps}{' '}
                  steps complete
                </span>
              </div>
              <ol className="mt-4 space-y-3">
                {application.onboarding.steps.map((step, index) => (
                  <li key={step.key} className="flex items-center gap-3">
                    <span
                      className={`flex h-7 w-7 flex-none items-center justify-center rounded-full text-xs font-bold ${
                        step.status === 'complete'
                          ? 'bg-emerald-600 text-white'
                          : step.status === 'current'
                            ? 'bg-emerald-100 text-emerald-700 ring-2 ring-emerald-500'
                            : 'bg-muted text-muted-foreground'
                      }`}
                    >
                      {step.status === 'complete' ? '✓' : index + 1}
                    </span>
                    <span
                      className={`text-sm ${
                        step.status === 'current'
                          ? 'font-semibold text-emerald-800'
                          : step.status === 'complete'
                            ? 'text-emerald-700'
                            : 'text-muted-foreground'
                      }`}
                    >
                      {step.label}
                      {step.status === 'current' ? ' — in progress' : ''}
                    </span>
                  </li>
                ))}
              </ol>
            </div>
          </Card>

          <Card className="space-y-4 p-6">
            <div>
              <h2 className="text-lg font-semibold">Co-branded campaigns</h2>
              <p className="text-sm text-muted-foreground">
                Fundraising pages that display your charity logo and charity code.
              </p>
            </div>
            <ul className="grid gap-3 sm:grid-cols-2">
              {CHARITY_CAMPAIGNS.map((campaign) => (
                <li key={campaign.slug} className="rounded-lg border border-border p-4">
                  <div className="flex items-center gap-3">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={campaign.charityLogoUrl}
                      alt={`${campaign.charityName} logo`}
                      className="h-9 w-9 rounded-full object-contain"
                    />
                    <div>
                      <p className="text-sm font-semibold">{campaign.charityName}</p>
                      <p className="text-xs text-muted-foreground">Code: {campaign.charityCode}</p>
                    </div>
                  </div>
                  <p className="mt-2 text-sm font-medium">{campaign.coBrandedTitle}</p>
                  <div className="mt-3 flex flex-wrap gap-3 text-xs font-semibold">
                    <Link
                      href={`/campaigns/charity/${campaign.slug}`}
                      className="text-emerald-700 underline"
                    >
                      Open campaign page
                    </Link>
                    <a
                      href={`/api/charity/impact-report?campaign=${encodeURIComponent(campaign.slug)}`}
                      download
                      className="text-emerald-700 underline"
                    >
                      Download impact report
                    </a>
                  </div>
                </li>
              ))}
            </ul>
            <Link
              href="/charity/impact-report"
              className="inline-flex items-center text-sm font-semibold text-emerald-700 underline"
            >
              View all shared impact reports
            </Link>
          </Card>
        </>
      )}
    </main>
  );
}
