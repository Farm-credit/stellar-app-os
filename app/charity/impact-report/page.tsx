import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ImpactReportCard } from '@/components/charity/ImpactReportCard';
import { CHARITY_CAMPAIGNS } from '@/lib/charity/data';
import { listCharityPartnerships } from '@/lib/charityPartnership';
import {
  buildCampaignImpactReport,
  buildPartnerImpactReport,
  type SharedImpactReport,
} from '@/lib/charity/reports';

interface Props {
  searchParams: Promise<{ campaign?: string; partner?: string }>;
}

/**
 * Shared impact report library for charity and NGO partners (#1705). Every
 * report listed here is the same file the partner organisation can download.
 */
export default async function CharityImpactReportPage({ searchParams }: Props) {
  const { campaign, partner } = await searchParams;
  const reports: SharedImpactReport[] = [];

  if (campaign || partner) {
    const report = campaign
      ? buildCampaignImpactReport(campaign)
      : buildPartnerImpactReport(partner ?? '');
    if (!report) notFound();
    reports.push(report);
  } else {
    for (const charityCampaign of CHARITY_CAMPAIGNS) {
      const report = buildCampaignImpactReport(charityCampaign.slug);
      if (report) reports.push(report);
    }
    for (const partnership of listCharityPartnerships()) {
      const report = buildPartnerImpactReport(partnership.partnerId);
      if (report) reports.push(report);
    }
  }

  return (
    <main className="mx-auto max-w-4xl space-y-8 px-4 py-10">
      <header className="space-y-2">
        <p className="text-sm font-semibold uppercase tracking-wider text-emerald-700">
          Charity &amp; NGO partnership
        </p>
        <h1 className="text-3xl font-bold">Shared impact reports</h1>
        <p className="max-w-2xl text-muted-foreground">
          Download the joint impact reports for co-branded campaigns and partner organisations. Each
          report is shared: the charity partner and the platform download the same file.
        </p>
      </header>

      <div className="space-y-6">
        {reports.map((report) => (
          <ImpactReportCard key={`${report.scope}-${report.id}`} report={report} />
        ))}
      </div>

      <div className="flex flex-wrap gap-4 text-sm">
        <Link href="/charity/dashboard" className="font-semibold text-emerald-700 underline">
          Partner dashboard
        </Link>
        <Link href="/charity" className="font-semibold text-emerald-700 underline">
          Charity partnership portal
        </Link>
      </div>
    </main>
  );
}
