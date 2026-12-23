/**
 * Shared impact reports for charity & NGO partnerships (#1705).
 *
 * Both the charity partner and the platform (or hosting partner organisation)
 * download the same report: a CSV summarising the partnership, campaign
 * results and partner portfolio impact.
 */

import {
  getCampaign,
  getProgressPercent,
  getRemainingMatchBalance,
  type Campaign,
} from '@/lib/campaigns/data';
import { getCharityCampaign } from '@/lib/charity/data';
import { getCharityPartnership } from '@/lib/charityPartnership';
import { PROJECT_IMPACT_DIMENSIONS } from '@/lib/impact/project-impact';
import { buildPartnerImpactFeed, getWhiteLabelConfig } from '@/lib/whiteLabel';

export interface ImpactReportMetric {
  metric: string;
  value: string;
  unit: string;
}

export interface ImpactReportSection {
  heading: string;
  metrics: ImpactReportMetric[];
}

export interface SharedImpactReport {
  scope: 'campaign' | 'partner';
  /** Campaign slug or partner id, depending on the scope. */
  id: string;
  title: string;
  charityName: string;
  charityCode?: string;
  partnerName?: string;
  campaignSlug?: string;
  campaignTitle?: string;
  generatedAt: string;
  sections: ImpactReportSection[];
}

function campaignImpactSection(campaign: Campaign): ImpactReportSection {
  const planted = Math.max(0, campaign.treesTarget - campaign.treesRemaining);
  return {
    heading: 'Campaign impact',
    metrics: [
      { metric: 'Trees planted', value: String(planted), unit: 'trees' },
      { metric: 'Trees remaining', value: String(campaign.treesRemaining), unit: 'trees' },
      { metric: 'Trees target', value: String(campaign.treesTarget), unit: 'trees' },
      { metric: 'Progress', value: String(getProgressPercent(campaign)), unit: '%' },
      { metric: 'Funds raised', value: String(campaign.raised), unit: 'USD' },
      {
        metric: 'Corporate match remaining',
        value: String(getRemainingMatchBalance(campaign)),
        unit: 'USD',
      },
    ],
  };
}

export function buildCampaignImpactReport(
  slug: string,
  now: Date = new Date()
): SharedImpactReport | undefined {
  const charityCampaign = getCharityCampaign(slug);
  const campaign = charityCampaign ?? getCampaign(slug);
  if (!campaign) return undefined;

  const charityName = charityCampaign?.charityName ?? campaign.charityName ?? 'Community partner';
  const charityCode = charityCampaign?.charityCode ?? campaign.charityCode;

  return {
    scope: 'campaign',
    id: campaign.slug,
    title: `Shared impact report: ${campaign.title}`,
    charityName,
    charityCode,
    campaignSlug: campaign.slug,
    campaignTitle: campaign.title,
    generatedAt: now.toISOString(),
    sections: [
      {
        heading: 'Partnership',
        metrics: [
          { metric: 'Charity partner', value: charityName, unit: '' },
          { metric: 'Charity code', value: charityCode ?? '', unit: '' },
          { metric: 'Campaign', value: campaign.title, unit: '' },
          { metric: 'Co-branded page', value: `/campaigns/charity/${campaign.slug}`, unit: '' },
          { metric: 'Shared by', value: `Farm-credit and ${charityName}`, unit: '' },
        ],
      },
      {
        heading: 'Campaign details',
        metrics: [
          { metric: 'Location', value: campaign.location, unit: '' },
          { metric: 'Ecosystem', value: campaign.ecosystem, unit: '' },
          { metric: 'Deadline', value: campaign.deadline, unit: '' },
        ],
      },
      campaignImpactSection(campaign),
    ],
  };
}

export function buildPartnerImpactReport(
  partnerId: string,
  now: Date = new Date()
): SharedImpactReport | undefined {
  const partnership = getCharityPartnership(partnerId);
  const config = getWhiteLabelConfig(partnerId);
  if (!partnership && !config) return undefined;

  const campaignSlug = partnership?.campaignSlug;
  const campaign = campaignSlug
    ? (getCharityCampaign(campaignSlug) ?? getCampaign(campaignSlug))
    : undefined;
  const charityName = partnership?.charityName ?? config?.branding.partnerName ?? partnerId;
  const charityCode = partnership?.charityCode ?? campaign?.charityCode;
  const partnerName = config?.branding.partnerName ?? partnership?.partnerName ?? partnerId;

  const sections: ImpactReportSection[] = [
    {
      heading: 'Partnership',
      metrics: [
        { metric: 'Partner organisation', value: partnerName, unit: '' },
        { metric: 'Charity partner', value: charityName, unit: '' },
        { metric: 'Charity code', value: charityCode ?? '', unit: '' },
        { metric: 'Campaign', value: campaign?.title ?? '', unit: '' },
        { metric: 'Shared by', value: `${partnerName} and ${charityName}`, unit: '' },
      ],
    },
  ];

  if (config) {
    const feed = buildPartnerImpactFeed(config, now.toISOString());
    sections.push({
      heading: 'Portfolio impact',
      metrics: [
        { metric: 'Branded projects', value: String(feed.projects.length), unit: 'projects' },
        ...PROJECT_IMPACT_DIMENSIONS.map((meta) => ({
          metric: meta.label,
          value: String(feed.totals[meta.dimension].value),
          unit: meta.unit,
        })),
      ],
    });
  }

  if (campaign) {
    sections.push(campaignImpactSection(campaign));
  }

  return {
    scope: 'partner',
    id: partnerId,
    title: `Shared impact report: ${campaign ? campaign.title : `${partnerName} x ${charityName}`}`,
    charityName,
    charityCode,
    partnerName,
    campaignSlug: campaign?.slug,
    campaignTitle: campaign?.title,
    generatedAt: now.toISOString(),
    sections,
  };
}

function escapeCsvField(value: string): string {
  if (/["\r\n,]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

export function renderSharedImpactReportCsv(report: SharedImpactReport): string {
  const sharedBy = report.partnerName
    ? `${report.partnerName} and ${report.charityName}`
    : `Farm-credit and ${report.charityName}`;

  const rows: string[][] = [
    ['Shared Impact Report', report.title],
    ['Report scope', report.scope === 'campaign' ? 'Campaign' : 'Partner organisation'],
    ['Charity partner', report.charityName],
    ['Charity code', report.charityCode ?? ''],
    ['Partner organisation', report.partnerName ?? ''],
    ['Campaign', report.campaignTitle ?? ''],
    ['Generated at', report.generatedAt],
    ['Shared by', sharedBy],
  ];

  for (const section of report.sections) {
    rows.push([]);
    rows.push([section.heading]);
    rows.push(['Metric', 'Value', 'Unit']);
    for (const metric of section.metrics) {
      rows.push([metric.metric, metric.value, metric.unit]);
    }
  }

  return rows.map((row) => row.map(escapeCsvField).join(',')).join('\r\n') + '\r\n';
}

export function impactReportFilename(report: SharedImpactReport): string {
  const safeId =
    report.id
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'report';
  return `charity-impact-report-${report.scope}-${safeId}.csv`;
}
