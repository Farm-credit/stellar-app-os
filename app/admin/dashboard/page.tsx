import { Activity, Archive, Clock3, Coins, Download, FileText, FolderKanban, HandCoins, Leaf, Users, Award } from 'lucide-react';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/molecules/Card';
import { TrendChart } from '@/components/organisms/AdminDashboard/TrendChart';
import type { DashboardActivity, AdminDashboardData } from '@/lib/types/adminDashboard';
import { getCorporateEsgData } from '@/lib/api/admin/esg';
import { getAdminDashboardData } from '@/lib/api/admin/dashboard';

const TREE_STATUSES = ['all', 'pending', 'planted', 'verified', 'failed'];

function formatCurrency(value: number): string {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: 0,
  }).format(value);
}


function formatCount(value: number): string {
  return new Intl.NumberFormat('en-US').format(value);
}


function formatRelativeTime(timestamp: string): string {
  const now = Date.now();
  const eventTime = new Date(timestamp).getTime();
  const diffMs = eventTime - now;
  const diffMinutes = Math.round(diffMs / (1000 * 60));

  const rtf = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });

  if (Math.abs(diffMinutes) < 60) {
    return rtf.format(diffMinutes, 'minute');
  }

  const diffHours = Math.round(diffMinutes / 60);
  if (Math.abs(diffHours) < 24) {
    return rtf.format(diffHours, 'hour');
  }

  const diffDays = Math.round(diffHours / 24);
  return rtf.format(diffDays, 'day');
}

function getActivityLabel(activity: DashboardActivity): string {
  switch (activity.type) {
    case 'project':
      return 'Project';
    case 'donation':
      return 'Donation';
    case 'mint':
      return 'Mint';
    case 'retire':
      return 'Retirement';
    default:
      return 'Activity';
  }
}

function getActivityTreeStatus(activity: DashboardActivity): string | null {
  const text = `${activity.title} ${activity.detail}`.toLowerCase();
  if (text.includes('planted')) return 'planted';
  if (text.includes('pending')) return 'pending';
  if (text.includes('verified')) return 'verified';
  if (text.includes('failed')) return 'failed';
  return null;
}

function getTreeAge(plantingDate: string): string {
  const planted = new Date(plantingDate).getTime();
  const now = Date.now();
  const diffDays = Math.floor((now - planted) / (1000 * 60 * 60 * 24));
  if (diffDays < 30) return `${diffDays} day${diffDays === 1 ? '' : 's'}`;
  const diffMonths = Math.floor(diffDays / 30);
  if (diffMonths < 12) return `${diffMonths} month${diffMonths === 1 ? '' : 's'}`;
  const diffYears = Math.floor(diffMonths / 12);
  return `${diffYears} year${diffYears === 1 ? '' : 's'}`;
}

function getMilestoneBadge(plantingDate: string): string | null {
  const planted = new Date(plantingDate).getTime();
  const diffDays = Math.floor((Date.now() - planted) / (1000 * 60 * 60 * 24));
  if (diffDays >= 1825) return '5 Year Milestone';
  if (diffDays >= 365) return '1 Year Milestone';
  if (diffDays >= 180) return '6 Month Milestone';
  if (diffDays >= 30) return '1 Month Milestone';
  return null;
}

function getTreeAgeAndMilestone(plantingDate: string): { age: string; milestone: string | null } {
  return {
    age: getTreeAge(plantingDate),
    milestone: getMilestoneBadge(plantingDate),
  };
}

export default async function AdminDashboardPage({
  searchParams,
}: {
  searchParams?: Promise<{ status?: string }> | { status?: string };
}) {
  const resolvedSearchParams = searchParams ? await searchParams : undefined;
  const selectedStatus =
    resolvedSearchParams?.status && TREE_STATUSES.includes(resolvedSearchParams.status)
      ? resolvedSearchParams.status
      : 'all';

  let dashboardData: AdminDashboardData | null = null;
  let loadError: string | null = null;

  try {
    dashboardData = await getAdminDashboardData();
  } catch (error) {
    console.error('Failed to load admin dashboard data', error);
    loadError = 'Unable to load dashboard metrics right now. Please try again shortly.';
  }

  let esg: Awaited<ReturnType<typeof getCorporateEsgData>> | null = null;
  try {
    esg = await getCorporateEsgData();
  } catch (error) {
    console.error('Failed to load ESG data', error);
  }

  if (loadError || !dashboardData) {
    return (
      <main
        className="mx-auto min-h-screen w-full max-w-7xl px-4 py-8 sm:px-6 lg:px-8"
        aria-label="Admin dashboard"
      >
        <header className="mb-8">
          <h1 className="text-3xl font-bold tracking-tight text-foreground">Admin dashboard</h1>
        </header>
        <Card role="alert">
          <CardHeader>
            <CardTitle className="text-xl">Dashboard unavailable</CardTitle>
            <CardDescription>
              {loadError ?? 'Dashboard data could not be loaded.'}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <a
              href="/admin/dashboard"
              className="inline-flex items-center gap-2 rounded-md border bg-background px-3 py-2 text-sm font-medium text-foreground transition-colors hover:bg-muted focus:outline-none focus:ring-2 focus:ring-stellar-blue"
            >
              Retry
            </a>
          </CardContent>
        </Card>
      </main>
    );
  }

  const { metrics, trends, recentActivity } = dashboardData;
  const displayedActivity =
    selectedStatus === 'all'
      ? recentActivity
      : recentActivity.filter((activity) => getActivityTreeStatus(activity) === selectedStatus);

  return (
    <main
      className="mx-auto min-h-screen w-full max-w-7xl px-4 py-8 sm:px-6 lg:px-8"
      aria-label="Admin dashboard"
    >
      <header className="mb-8 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-3xl font-bold tracking-tight text-foreground">Admin dashboard</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            Centralized platform health metrics, operational trends, and latest system activity.
          </p>
        </div>
        <a
          href="/api/corporate/esg/export"
          className="inline-flex items-center gap-2 rounded-md border bg-background px-3 py-2 text-sm font-medium text-foreground transition-colors hover:bg-muted focus:outline-none focus:ring-2 focus:ring-stellar-blue"
          aria-label="Export ESG report as PDF"
        >
          <Download className="h-4 w-4" aria-hidden="true" />
          Export PDF
        </a>
        <div className="inline-flex items-center gap-2 rounded-md border bg-muted/40 px-3 py-2 text-sm text-muted-foreground">
          <Clock3 className="h-4 w-4" aria-hidden="true" />
          Updated moments ago
        </div>
      </header>

      {esg && (
        <section aria-labelledby="esg-heading" className="mb-8 space-y-4">
          <h2 id="esg-heading" className="text-xl font-semibold text-foreground">
            ESG impact
          </h2>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <Card>
              <CardHeader className="pb-2">
                <CardDescription className="flex items-center gap-2 text-muted-foreground">
                  <Leaf className="h-4 w-4" aria-hidden="true" />
                  Trees funded
                </CardDescription>
                <CardTitle className="text-3xl">{formatCount(esg.treesFunded)}</CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-sm text-muted-foreground">
                  Total trees funded through corporate sponsorships.
                </p>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardDescription className="flex items-center gap-2 text-muted-foreground">
                  <Coins className="h-4 w-4" aria-hidden="true" />
                  CO2 sequestered
                </CardDescription>
                <CardTitle className="text-3xl">
                  {formatCount(esg.co2SequesteredTonnes)} t
                </CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-sm text-muted-foreground">
                  Estimated tonnes of CO2 sequestered (GHG Protocol aligned).
                </p>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardDescription className="flex items-center gap-2 text-muted-foreground">
                  <Leaf className="h-4 w-4" aria-hidden="true" />
                  Biodiversity contribution
                </CardDescription>
                <CardTitle className="text-3xl">{formatCount(esg.biodiversityScore)}</CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-sm text-muted-foreground">
                  Weighted biodiversity index across funded projects (TNFD aligned).
                </p>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardDescription className="flex items-center gap-2 text-muted-foreground">
                  <Users className="h-4 w-4" aria-hidden="true" />
                  Employee engagement
                </CardDescription>
                <CardTitle className="text-3xl">{formatCount(esg.engagedEmployees)}</CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-sm text-muted-foreground">
                  Employees participating in sponsored sustainability initiatives.
                </p>
              </CardContent>
            </Card>
          </div>
          <p className="text-xs text-muted-foreground">
            Metrics aligned with GRI 304, SASB, and GHG Protocol reporting frameworks. Data available
            via the BI API at <code>/api/corporate/esg</code>.
          </p>
        </section>
      )}

      <section aria-labelledby="overview-heading" className="mb-8 space-y-4">
        <h2 id="overview-heading" className="text-xl font-semibold text-foreground">
          Overview
        </h2>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <Card>
            <CardHeader className="pb-2">
              <CardDescription className="flex items-center gap-2 text-muted-foreground">
                <FolderKanban className="h-4 w-4" aria-hidden="true" />
                Total projects
              </CardDescription>
              <CardTitle className="text-3xl">{formatCount(metrics.totalProjects)}</CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-sm text-muted-foreground">
                Active {metrics.activeProjects} | Pending {metrics.pendingProjects} | Archived{' '}
                {metrics.archivedProjects}
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2">
              <CardDescription className="flex items-center gap-2 text-muted-foreground">
                <HandCoins className="h-4 w-4" aria-hidden="true" />
                Donations processed
              </CardDescription>
              <CardTitle className="text-3xl">
                {formatCurrency(metrics.totalDonationsProcessed)}
              </CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-sm text-muted-foreground">
                Cumulative donation value processed by the platform.
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2">
              <CardDescription className="flex items-center gap-2 text-muted-foreground">
                <Coins className="h-4 w-4" aria-hidden="true" />
                Credits minted
              </CardDescription>
              <CardTitle className="text-3xl">{formatCount(metrics.totalCreditsMinted)}</CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-sm text-muted-foreground">
                Total credits issued since platform launch.
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2">
              <CardDescription className="flex items-center gap-2 text-muted-foreground">
                <Archive className="h-4 w-4" aria-hidden="true" />
                Credits retired
              </CardDescription>
              <CardTitle className="text-3xl">{formatCount(metrics.totalCreditsRetired)}</CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-sm text-muted-foreground">
                Total credits permanently retired by buyers.
              </p>
            </CardContent>
          </Card>
        </div>
      </section>

      <section aria-labelledby="tax-heading" className="mb-8">
        <Card>
          <CardHeader>
            <CardDescription className="flex items-center gap-2 text-muted-foreground">
              <FileText className="h-4 w-4" aria-hidden="true" />
              Tax reporting
            </CardDescription>
            <CardTitle id="tax-heading" className="text-xl">
              1099 form generation
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-sm text-muted-foreground">
              IRS 1099 forms are generated automatically for sponsors with more than $20,000 in
              annual sponsorships for carbon credit deductions.
            </p>
          </CardContent>
        </Card>
      </section>

      <section className="mb-8">
        <TrendChart points={trends} />
      </section>

      <section aria-labelledby="activity-heading">
        <Card>
          <CardHeader>
            <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
              <div>
                <CardTitle id="activity-heading" className="text-xl">
                  Recent activity feed
                </CardTitle>
                <CardDescription>Latest platform actions in chronological order.</CardDescription>
              </div>
              <form method="get" className="flex items-center gap-2">
                <label htmlFor="status" className="text-sm font-medium text-muted-foreground">
                  Filter by status
                </label>
                <select
                  id="status"
                  name="status"
                  defaultValue={selectedStatus}
                  className="rounded-md border bg-background px-3 py-1 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-stellar-blue"
                >
                  {TREE_STATUSES.map((status) => (
                    <option key={status} value={status}>
                      {status.charAt(0).toUpperCase() + status.slice(1)}
                    </option>
                  ))}
                </select>
                <button
                  type="submit"
                  className="rounded-md bg-stellar-blue px-3 py-1 text-sm font-medium text-white transition-colors hover:bg-stellar-blue/80 focus:outline-none focus:ring-2 focus:ring-stellar-blue"
                >
                  Apply
                </button>
              </form>
            </div>
          </CardHeader>
          <CardContent>
            {displayedActivity.length === 0 ? (
              <p className="text-sm text-muted-foreground" role="status">
                No recent activity matches the selected status.
              </p>
            ) : (
              <ul className="space-y-4" role="list">
                {displayedActivity.map((activity) => (
                  <li key={activity.id} className="flex items-start gap-3 rounded-lg border p-4">
                    <span className="mt-0.5 inline-flex h-8 w-8 items-center justify-center rounded-full bg-stellar-blue/15 text-stellar-blue">
                      <Activity className="h-4 w-4" aria-hidden="true" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-semibold text-foreground">
                        {activity.title}
                        <span className="ml-2 rounded bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">
                          {getActivityLabel(activity)}
                        </span>
                      </p>
                      <p className="mt-1 text-sm text-muted-foreground">{activity.detail}</p>
                      {activity.plantingDate && (
                        <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                          <span className="inline-flex items-center gap-1 rounded bg-muted px-2 py-0.5 font-medium">
                            Age: {getTreeAgeAndMilestone(activity.plantingDate).age}
                          </span>
                          {getTreeAgeAndMilestone(activity.plantingDate).milestone && (
                            <span className="inline-flex items-center gap-1 rounded bg-stellar-blue/15 px-2 py-0.5 font-medium text-stellar-blue">
                              <Award className="h-3 w-3" aria-hidden="true" />
                              {getTreeAgeAndMilestone(activity.plantingDate).milestone}
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                    <time
                      dateTime={activity.timestamp}
                      className="shrink-0 text-xs text-muted-foreground"
                      aria-label={`Occurred ${formatRelativeTime(activity.timestamp)}`}
                    >
                      {formatRelativeTime(activity.timestamp)}
                    </time>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </section>
    </main>
  );
}
