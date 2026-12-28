import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ImpactReportCard } from '@/components/charity/ImpactReportCard';
import { getCharityPartnership } from '@/lib/charityPartnership';
import { buildPartnerImpactReport } from '@/lib/charity/reports';
import { getWhiteLabelConfig } from '@/lib/whiteLabel';

interface Props {
  params: Promise<{ partnerId: string }>;
}

/**
 * Shared impact report page for a partner organisation and its charity partner
 * (#1705). Both parties can download the same report from here.
 */
export default async function PartnerSharedImpactReportPage({ params }: Props) {
  const { partnerId } = await params;
  const config = getWhiteLabelConfig(partnerId);
  const charity = getCharityPartnership(partnerId);

  if (!config && !charity) {
    notFound();
  }

  const report = buildPartnerImpactReport(partnerId);
  if (!report) notFound();

  const partnerName = config?.branding.partnerName ?? charity?.partnerName ?? partnerId;
  const charityName = charity?.charityName ?? report.charityName;

  return (
    <main className="mx-auto max-w-4xl space-y-8 px-4 py-10">
      <header className="space-y-3">
        <div className="flex flex-wrap items-center gap-4">
          {charity?.logoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={charity.logoUrl}
              alt={`${charityName} logo`}
              className="h-12 w-12 rounded-full object-contain"
            />
          ) : null}
          <div>
            <p className="text-xs uppercase tracking-wide text-muted-foreground">
              Shared impact reporting
            </p>
            <h1 className="text-2xl font-bold">
              {partnerName} × {charityName}
            </h1>
          </div>
        </div>
        <p className="text-sm text-muted-foreground">
          This report is available to both parties. Your partner organisation and {charityName} can
          download the same file.
        </p>
      </header>

      <ImpactReportCard report={report} />

      <div className="flex flex-wrap gap-4 text-sm">
        <Link
          href={`/partner/${encodeURIComponent(partnerId)}`}
          className="font-semibold text-emerald-700 underline"
        >
          Partner storefront
        </Link>
        <Link
          href={`/partner/${encodeURIComponent(partnerId)}/admin`}
          className="font-semibold text-emerald-700 underline"
        >
          Partner admin
        </Link>
        <Link href="/charity/impact-report" className="font-semibold text-emerald-700 underline">
          All shared impact reports
        </Link>
      </div>
    </main>
  );
}
