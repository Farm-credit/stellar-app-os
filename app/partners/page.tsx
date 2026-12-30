import Link from 'next/link';
import { listPlantingPartners } from '@/lib/planting-partner-profile';

export const dynamic = 'force-dynamic';

export default async function PartnersPage() {
  const partners = await listPlantingPartners().catch(() => null);
  return (
    <main className="mx-auto max-w-5xl space-y-6 px-4 py-12">
      <h1 className="text-3xl font-bold">Planting partners</h1>
      {partners === null ? (
        <p role="alert">Partner profiles are temporarily unavailable.</p>
      ) : partners.length === 0 ? (
        <p>No planting partners are recorded.</p>
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2">
          {partners.map((partner) => (
            <li key={partner.slug} className="rounded-xl border p-4">
              <Link className="font-semibold underline" href={`/partners/${partner.slug}`}>
                {partner.name}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
