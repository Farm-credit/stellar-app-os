import React from 'react';
import { NFTMarketplace } from '@/components/organisms/NFTMarketplace/NFTMarketplace';
import { FractionalShareMarketplace } from '@/components/organisms/FractionalShareMarketplace/FractionalShareMarketplace';

export const metadata = {
  title: 'Tree Sponsorship NFT Marketplace | FarmCredit Stellar OS',
  description:
    'Trade tree sponsorship NFTs on the OpenSea-style secondary marketplace with on-chain royalties for planters, and buy fractional micro-shares of high-impact certificates.',
};

export default function TreeNFTMarketplacePage() {
  return (
    <main className="container mx-auto px-4 py-8 max-w-7xl space-y-12">
      <section aria-labelledby="fractional-shares-heading">
        <h2
          id="fractional-shares-heading"
          className="text-2xl font-semibold tracking-tight mb-4"
        >
          Fractional Impact Certificates
        </h2>
        <p className="text-sm text-muted-foreground mb-6">
          Buy $5–$25 micro-shares of high-impact tree certificates with your Stellar wallet,
          track your proportional CO2 offset, and recombine full shares to redeem the
          underlying NFT certificate.
        </p>
        <FractionalShareMarketplace />
      </section>

      <section aria-labelledby="nft-marketplace-heading">
        <h2
          id="nft-marketplace-heading"
          className="text-2xl font-semibold tracking-tight mb-4"
        >
          Tree Sponsorship NFTs
        </h2>
        <NFTMarketplace />
      </section>
    </main>
  );
}