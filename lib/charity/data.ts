import { CAMPAIGNS, type Campaign } from '@/lib/campaigns/data';

export interface CharityCampaign extends Campaign {
  description: string;
  charityCode: string;
  charityName: string;
  charityLogoUrl: string;
  coBrandedTitle: string;
}

const CHARITY_CAMPAIGN_DESCRIPTIONS: Record<string, string> = {
  'mangrove-guardians-q3':
    'A co-branded fundraising campaign with Niger Delta Coastal Trust to restore the Sundarbans coastal shield, planting native mangroves that protect communities from storm surges and store carbon.',
  'cloud-forest-rescue-q4':
    'A co-branded fundraising campaign with Mount Cameroon Forest Alliance to reconnect fragmented cloud forest habitat, protect endemic species and support community nurseries.',
};

type CampaignWithCharity = Campaign &
  Required<Pick<Campaign, 'charityCode' | 'charityName' | 'charityLogoUrl'>>;

function hasCharityPartner(campaign: Campaign): campaign is CampaignWithCharity {
  return Boolean(campaign.charityCode && campaign.charityName && campaign.charityLogoUrl);
}

/**
 * Fundraising campaigns run in partnership with charities and NGOs. Every entry
 * carries the charity code, display name and logo used for co-branding.
 */
export const CHARITY_CAMPAIGNS: CharityCampaign[] = CAMPAIGNS.filter(hasCharityPartner).map(
  (campaign) => ({
    ...campaign,
    description:
      CHARITY_CAMPAIGN_DESCRIPTIONS[campaign.slug] ??
      `${campaign.title} — a co-branded fundraising campaign in ${campaign.location}.`,
    charityCode: campaign.charityCode,
    charityName: campaign.charityName,
    charityLogoUrl: campaign.charityLogoUrl,
    coBrandedTitle: campaign.coBrandedTitle ?? `${campaign.title} with ${campaign.charityName}`,
  })
);

export function getCharityCampaign(slug: string): CharityCampaign | undefined {
  return CHARITY_CAMPAIGNS.find((campaign) => campaign.slug === slug);
}

export function getCharityCampaignByCode(charityCode: string): CharityCampaign | undefined {
  const normalized = charityCode.trim().toUpperCase();
  return CHARITY_CAMPAIGNS.find((campaign) => campaign.charityCode.toUpperCase() === normalized);
}

export function getCharityCampaignsForCharity(charityName: string): CharityCampaign[] {
  const normalized = charityName.trim().toLowerCase();
  return CHARITY_CAMPAIGNS.filter((campaign) => campaign.charityName.toLowerCase() === normalized);
}
