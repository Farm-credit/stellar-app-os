export interface CharityPartnership {
  partnerId: string;
  charityName: string;
  logoUrl?: string;
  partnerName?: string;
  charityCode?: string;
  campaignSlug?: string;
}

const CHARITY_PARTNERSHIPS: Record<string, CharityPartnership> = {
  'partner-acme': {
    partnerId: 'partner-acme',
    charityName: 'Niger Delta Coastal Trust',
    logoUrl: '/charities/niger-delta-coastal-trust.svg',
    partnerName: 'Acme Foundation',
    charityCode: 'MANGROVE-01',
    campaignSlug: 'mangrove-guardians-q3',
  },
  'partner-greenbank': {
    partnerId: 'partner-greenbank',
    charityName: 'Mount Cameroon Forest Alliance',
    logoUrl: '/charities/mount-cameroon-forest-alliance.svg',
    partnerName: 'GreenBank Rewards',
    charityCode: 'CLOUD-02',
    campaignSlug: 'cloud-forest-rescue-q4',
  },
};

function slugify(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export function getCharityPartnership(partnerId: string): CharityPartnership | undefined {
  if (CHARITY_PARTNERSHIPS[partnerId]) {
    return CHARITY_PARTNERSHIPS[partnerId];
  }
  const normalized = slugify(partnerId);
  return Object.values(CHARITY_PARTNERSHIPS).find(
    (partnership) => slugify(partnership.charityName) === normalized
  );
}

export function listCharityPartnerships(): CharityPartnership[] {
  return Object.values(CHARITY_PARTNERSHIPS);
}

export function getCharityPartnershipByCode(charityCode: string): CharityPartnership | undefined {
  const normalized = charityCode.trim().toUpperCase();
  return Object.values(CHARITY_PARTNERSHIPS).find(
    (partnership) => partnership.charityCode?.toUpperCase() === normalized
  );
}
