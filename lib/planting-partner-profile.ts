import { getPool } from '@/lib/db/client';
import { getActiveCertification } from '@/lib/partner-certification';
import { StrKey } from '@stellar/stellar-sdk';
import type { NetworkType } from '@/lib/types/wallet';

export interface PlantingPartnerProfile {
  slug: string;
  name: string;
  projects: Array<{ name: string; region: string; treesPlanted: number }>;
  treesPlanted: number;
  firstPlantedAt: string | null;
  certificationExpiresAt: string | null;
  externalCertifications: Array<{ issuer: string; certificateId: string; evidenceUrl: string }>;
  fundingNetworks: NetworkType[];
}

export async function listPlantingPartners() {
  // Seed banks are the persistent organisation registry. The ID suffix prevents
  // collisions when different organisation names normalize to the same slug.
  const { rows } = await getPool().query<{ name: string; slug: string }>(
    `SELECT partner_org AS name,
            trim(both '-' from regexp_replace(lower(partner_org), '[^a-z0-9]+', '-', 'g')) || '-' || min(id)::text AS slug
       FROM seed_banks GROUP BY partner_org`
  );
  return rows;
}

async function findPartner(slug: string) {
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) || slug.length > 160) return null;
  return (await listPlantingPartners()).find((row) => row.slug === slug) ?? null;
}

export async function getPartnerFundingAddress(
  slug: string,
  network: NetworkType
): Promise<string | null> {
  const partner = await findPartner(slug);
  if (!partner) return null;
  const { rows } = await getPool().query<{ stellar_address: string }>(
    'SELECT stellar_address FROM planting_partner_funding_destinations WHERE partner_org = $1 AND network = $2 AND enabled AND reviewed_at <= NOW()',
    [partner.name, network]
  );
  const address = rows[0]?.stellar_address;
  return address && StrKey.isValidEd25519PublicKey(address) ? address : null;
}

export async function getPlantingPartnerProfile(
  slug: string
): Promise<PlantingPartnerProfile | null> {
  const partner = await findPartner(slug);
  if (!partner) return null;
  const { rows: projects } = await getPool().query<{
    name: string;
    region: string;
    treesPlanted: number;
    firstPlantedAt: string | null;
  }>(
    `SELECT COALESCE(t.region, 'Unknown region') AS name, t.country_code AS region,
            count(*) FILTER (WHERE t.planted_at IS NOT NULL)::int AS "treesPlanted",
            min(t.planted_at)::text AS "firstPlantedAt"
       FROM trees t JOIN seed_batches b ON b.id = t.seed_batch_id
       JOIN seed_banks sb ON sb.id = b.seed_bank_id
      WHERE sb.partner_org = $1 AND t.deleted_at IS NULL
      GROUP BY t.region, t.country_code ORDER BY t.region, t.country_code`,
    [partner.name]
  );
  const dates = projects
    .flatMap((project) => (project.firstPlantedAt ? [project.firstPlantedAt] : []))
    .sort();
  const certification = getActiveCertification(slug);
  const { rows: externalCertifications } = await getPool().query<
    PlantingPartnerProfile['externalCertifications'][number]
  >(
    `SELECT issuer, certificate_id AS "certificateId", evidence_url AS "evidenceUrl"
       FROM planting_partner_external_certifications
      WHERE partner_org = $1 AND reviewed_at <= NOW() AND expires_at > NOW() AND revoked_at IS NULL`,
    [partner.name]
  );
  const { rows: funding } = await getPool().query<{
    network: NetworkType;
    stellar_address: string;
  }>(
    'SELECT network, stellar_address FROM planting_partner_funding_destinations WHERE partner_org = $1 AND enabled AND reviewed_at <= NOW()',
    [partner.name]
  );
  return {
    ...partner,
    projects: projects.map(({ name, region, treesPlanted }) => ({ name, region, treesPlanted })),
    treesPlanted: projects.reduce((sum, project) => sum + project.treesPlanted, 0),
    firstPlantedAt: dates[0] ?? null,
    certificationExpiresAt:
      certification?.organisationName === partner.name ? certification.expiresAt : null,
    externalCertifications,
    fundingNetworks: funding
      .filter((row) => StrKey.isValidEd25519PublicKey(row.stellar_address))
      .map((row) => row.network),
  };
}
