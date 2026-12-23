import { NextResponse } from 'next/server';
import {
  buildCampaignImpactReport,
  buildPartnerImpactReport,
  impactReportFilename,
  renderSharedImpactReportCsv,
} from '@/lib/charity/reports';

export const runtime = 'nodejs';

/**
 * GET /api/charity/impact-report?campaign=<slug> | ?partner=<partnerId>
 *
 * Shared impact report available to both the charity partner and the platform.
 * Returns a downloadable CSV with an attachment filename.
 */
export function GET(request: Request) {
  const url = new URL(request.url);
  const campaignSlug = url.searchParams.get('campaign')?.trim();
  const partnerId = url.searchParams.get('partner')?.trim();

  if (!campaignSlug && !partnerId) {
    return NextResponse.json(
      { error: 'Provide a campaign or partner query parameter' },
      { status: 400 }
    );
  }

  const report = campaignSlug
    ? buildCampaignImpactReport(campaignSlug)
    : buildPartnerImpactReport(partnerId as string);

  if (!report) {
    return NextResponse.json(
      {
        error: campaignSlug
          ? `Campaign ${campaignSlug} not found`
          : `Partner ${partnerId} not found`,
      },
      { status: 404 }
    );
  }

  const csv = renderSharedImpactReportCsv(report);
  const filename = impactReportFilename(report);

  return new NextResponse(csv, {
    status: 200,
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Cache-Control': 'no-store',
    },
  });
}
