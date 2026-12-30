import { notFound } from 'next/navigation';
import { getPlantingPartnerProfile } from '@/lib/planting-partner-profile';
import { PartnerCertificationBadge } from '@/components/molecules/PartnerCertificationBadge/PartnerCertificationBadge';
import { PartnerFunding } from '@/components/organisms/PartnerFunding';

export const dynamic = 'force-dynamic';

export default async function PartnerProfilePage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  let partner;
  try {
    partner = await getPlantingPartnerProfile(slug);
  } catch {
    return (
      <main className="mx-auto max-w-5xl p-6">
        <h1 className="text-3xl font-bold">Planting partner</h1>
        <p role="alert">The profile is temporarily unavailable. Please try again later.</p>
      </main>
    );
  }
  if (!partner) notFound();
  return (
    <main className="mx-auto max-w-5xl space-y-8 px-4 py-12">
      <header>
        <h1 className="text-3xl font-bold">{partner.name}</h1>
        <p className="text-muted-foreground">Planting partner organisation</p>
      </header>
      <section className="grid gap-4 sm:grid-cols-2">
        <div className="rounded-xl border p-5">
          <h2>Recorded trees planted via the platform</h2>
          <p className="text-3xl font-bold">{partner.treesPlanted}</p>
          <p className="text-sm text-muted-foreground">Based on tree seed provenance records.</p>
        </div>
        <div className="rounded-xl border p-5">
          <h2>First recorded planting</h2>
          <p className="text-2xl font-bold">
            {partner.firstPlantedAt
              ? new Date(partner.firstPlantedAt).toLocaleDateString('en', { timeZone: 'UTC' })
              : 'Unavailable'}
          </p>
        </div>
      </section>
      <section className="space-y-3">
        <h2 className="text-xl font-semibold">Planting sites</h2>
        {partner.projects.length ? (
          <ul className="grid gap-4 sm:grid-cols-2">
            {partner.projects.map((project) => (
              <li key={`${project.name}-${project.region}`} className="rounded-xl border p-4">
                <h3 className="font-semibold">
                  {project.name}, {project.region}
                </h3>
                <p>{project.treesPlanted} recorded trees planted</p>
              </li>
            ))}
          </ul>
        ) : (
          <p>No linked planting sites are available.</p>
        )}
      </section>
      <section className="space-y-3">
        <h2 className="text-xl font-semibold">Certifications</h2>
        {partner.certificationExpiresAt && (
          <PartnerCertificationBadge expiresAt={partner.certificationExpiresAt} />
        )}
        {partner.externalCertifications.map((certification) => (
          <a
            key={`${certification.issuer}-${certification.certificateId}`}
            href={certification.evidenceUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="mr-2 inline-block rounded-full border px-3 py-1 text-sm font-medium text-stellar-green"
          >
            {certification.issuer} · {certification.certificateId}
          </a>
        ))}
        {!partner.certificationExpiresAt && !partner.externalCertifications.length && (
          <p>No active verified certifications are recorded.</p>
        )}
      </section>
      <section className="space-y-3 rounded-xl border p-5">
        <h2 className="text-xl font-semibold">Fund trees through {partner.name}</h2>
        <PartnerFunding slug={partner.slug} networks={partner.fundingNetworks} />
      </section>
    </main>
  );
}
