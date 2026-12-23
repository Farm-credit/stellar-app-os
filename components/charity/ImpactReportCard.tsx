import { Badge } from '@/components/ui/badge';
import type { SharedImpactReport } from '@/lib/charity/reports';

export function impactReportDownloadHref(report: SharedImpactReport): string {
  const key = report.scope === 'campaign' ? 'campaign' : 'partner';
  return `/api/charity/impact-report?${key}=${encodeURIComponent(report.id)}`;
}

/**
 * Preview of a shared charity impact report with a download link. Both the
 * charity partner and the platform use the same downloadable file.
 */
export function ImpactReportCard({ report }: { report: SharedImpactReport }) {
  const downloadHref = impactReportDownloadHref(report);

  return (
    <section
      className="rounded-xl border border-border bg-card p-6 shadow-sm"
      data-testid="shared-impact-report"
    >
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          {report.charityCode ? (
            <Badge variant="outline">Charity code: {report.charityCode}</Badge>
          ) : null}
          <h2 className="mt-2 text-xl font-semibold">{report.title}</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {report.charityName}
            {report.partnerName ? ` × ${report.partnerName}` : ''} • Generated{' '}
            {new Date(report.generatedAt).toLocaleDateString('en-US', {
              year: 'numeric',
              month: 'short',
              day: 'numeric',
            })}
          </p>
        </div>
        <a
          href={downloadHref}
          download
          className="inline-flex items-center rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700"
        >
          Download shared report (CSV)
        </a>
      </div>

      <p className="mt-3 text-sm text-muted-foreground">
        Both parties can download and share this report.
      </p>

      <div className="mt-6 space-y-6">
        {report.sections.map((section) => (
          <div key={section.heading}>
            <h3 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
              {section.heading}
            </h3>
            <dl className="mt-2 grid gap-2 sm:grid-cols-2">
              {section.metrics.map((metric) => (
                <div
                  key={metric.metric}
                  className="flex items-baseline justify-between gap-3 rounded-lg border border-border px-3 py-2 text-sm"
                >
                  <dt className="text-muted-foreground">{metric.metric}</dt>
                  <dd className="text-right font-semibold">
                    {metric.value}
                    {metric.unit ? ` ${metric.unit}` : ''}
                  </dd>
                </div>
              ))}
            </dl>
          </div>
        ))}
      </div>
    </section>
  );
}
