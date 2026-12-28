'use client';

import { FractionalShareMarketplace } from '@/components/organisms/FractionalShareMarketplace/FractionalShareMarketplace';

export function MicroSponsorshipMarketplace() {
  return (
    <section aria-labelledby="micro-sponsorship-heading" className="space-y-4">
      <div>
        <h2 id="micro-sponsorship-heading" className="text-2xl font-semibold tracking-tight">
          Micro-Sponsorship Marketplace
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Fractional ownership of verified impact certificates with $5–$25 tickets.
        </p>
      </div>
      <FractionalShareMarketplace showHeader={false} />
    </section>
  );
}
