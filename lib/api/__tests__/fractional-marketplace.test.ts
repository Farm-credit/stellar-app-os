import { beforeEach, describe, expect, it, vi } from 'vitest';

const fractionalStellar = vi.hoisted(() => ({
  buyImpactShares: vi.fn(),
  buyCarbonShares: vi.fn(),
  getImpactCertificateOf: vi.fn(),
  redeemImpactCertificate: vi.fn(),
}));

vi.mock('@/lib/stellar/fractional-marketplace', () => fractionalStellar);

import {
  __resetFractionalMarketplaceForTests,
  getFractionalHoldings,
  getFractionalPlots,
  purchaseMicroShares,
  recombineFractions,
} from '@/lib/api/marketplace';

const signTransaction = vi.fn(async () => 'signed-xdr');

describe('fractional marketplace API (#2015)', () => {
  beforeEach(() => {
    __resetFractionalMarketplaceForTests();
    vi.clearAllMocks();
    fractionalStellar.buyImpactShares.mockResolvedValue('impact-tx-hash');
    fractionalStellar.buyCarbonShares.mockResolvedValue('carbon-tx-hash');
    fractionalStellar.getImpactCertificateOf.mockResolvedValue(7);
    fractionalStellar.redeemImpactCertificate.mockResolvedValue({
      txHash: 'redeem-tx-hash',
      tokenId: 7,
    });
  });

  it('lists fractional plots with on-chain identifiers and micro-share pricing', async () => {
    const plots = await getFractionalPlots();
    expect(plots).toHaveLength(2);
    expect(plots.every((plot) => plot.onChainId !== undefined)).toBe(true);
    expect(plots.find((plot) => plot.certificateId === 'cert-amazon-001')).toMatchObject({
      contract: 'impact-certificate',
      pricePerShareUsd: 12.5,
    });
  });

  it('records a micro-share purchase and aggregates holdings with proportional CO2', async () => {
    const purchase = await purchaseMicroShares({
      certificateId: 'cert-amazon-001',
      buyerId: 'G-BUYER',
      shares: 2,
    });

    expect(purchase.totalUsd).toBe(25);
    expect(purchase.ownedShares).toBe(2);
    expect(purchase.txHash).toMatch(/^micro/);

    const portfolio = await getFractionalHoldings('G-BUYER');
    expect(portfolio.totals).toMatchObject({
      certificates: 1,
      shares: 2,
      redeemableCertificates: 0,
    });
    expect(portfolio.totals.co2Offset).toBeCloseTo(0.1);
    expect(portfolio.totals.valueUsd).toBeCloseTo(25);
    expect(portfolio.holdings[0]).toMatchObject({
      certificateId: 'cert-amazon-001',
      ownershipRatio: 0.02,
      redeemable: false,
    });
  });

  it('rejects tickets above the $25 micro-sponsorship cap', async () => {
    await expect(
      purchaseMicroShares({
        certificateId: 'cert-amazon-001',
        buyerId: 'G-BUYER',
        shares: 3,
      }),
    ).rejects.toThrow('Maximum micro-sponsorship is $25');
  });

  it('submits impact share purchases through the Stellar wallet', async () => {
    const result = await purchaseMicroShares({
      certificateId: 'cert-amazon-001',
      buyerId: 'G-WALLET',
      walletAddress: 'G-WALLET',
      shares: 1,
      network: 'testnet',
      signTransaction,
    });

    expect(fractionalStellar.buyImpactShares).toHaveBeenCalledWith({
      buyer: 'G-WALLET',
      plotId: 0,
      amount: 125_000_000n,
      network: 'testnet',
      signTransaction,
    });
    expect(result.txHash).toBe('impact-tx-hash');
  });

  it('submits carbon micro-purchases through the carbon fractionalization contract', async () => {
    const result = await purchaseMicroShares({
      certificateId: 'cert-sahara-002',
      buyerId: 'G-WALLET',
      walletAddress: 'G-WALLET',
      shares: 1,
      network: 'mainnet',
      signTransaction,
    });

    expect(fractionalStellar.buyCarbonShares).toHaveBeenCalledWith({
      buyer: 'G-WALLET',
      projectId: 0,
      tonnes: 1n,
      network: 'mainnet',
      signTransaction,
    });
    expect(result.txHash).toBe('carbon-tx-hash');
  });

  it('requires a wallet address when a signer is supplied', async () => {
    await expect(
      purchaseMicroShares({
        certificateId: 'cert-amazon-001',
        buyerId: 'G-WALLET',
        shares: 1,
        signTransaction,
      }),
    ).rejects.toThrow('A Stellar wallet address is required');
  });

  it('requires full shares before recombination can redeem the NFT', async () => {
    await purchaseMicroShares({
      certificateId: 'cert-amazon-001',
      buyerId: 'G-BUYER',
      shares: 1,
    });

    await expect(
      recombineFractions({
        certificateId: 'cert-amazon-001',
        holderId: 'G-BUYER',
      }),
    ).rejects.toThrow('Insufficient shares to recombine');
  });

  it('recombines a full wallet position by redeeming the on-chain certificate', async () => {
    const result = await recombineFractions({
      certificateId: 'cert-amazon-001',
      holderId: 'G-WALLET',
      walletAddress: 'G-WALLET',
      network: 'testnet',
      signTransaction,
    });

    expect(fractionalStellar.getImpactCertificateOf).toHaveBeenCalledWith(
      0,
      'G-WALLET',
      'testnet',
    );
    expect(fractionalStellar.redeemImpactCertificate).toHaveBeenCalledWith({
      holder: 'G-WALLET',
      tokenId: 7,
      network: 'testnet',
      signTransaction,
    });
    expect(result).toMatchObject({
      nftTokenId: '7',
      txHash: 'redeem-tx-hash',
      sharesBurned: 100,
    });
  });

  it('rejects recombination for carbon positions because they have no NFT certificate', async () => {
    await expect(
      recombineFractions({
        certificateId: 'cert-sahara-002',
        holderId: 'G-WALLET',
        walletAddress: 'G-WALLET',
        contract: 'carbon',
        signTransaction,
      }),
    ).rejects.toThrow('Carbon fractional positions do not back an NFT certificate');
  });
});
