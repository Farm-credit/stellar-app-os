import { NextResponse } from 'next/server';
import { MAX_BATCH_TREES, buildDonationTransaction } from '@/lib/stellar/transaction';
import { calculateDonationAllocation } from '@/lib/constants/donation';
import type { BuildDonationTransactionRequest } from '@/lib/types/donation-payment';
import { withWalletLock } from '@/lib/cache/redlock';
import logger from '@/lib/logger';
import { getPartnerFundingAddress } from '@/lib/planting-partner-profile';
import { networkConfig } from '@/lib/config/network';

export const runtime = 'nodejs';

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as BuildDonationTransactionRequest & {
      regionId?: string;
      slippageTolerance?: number;
      asset?: 'USDC' | 'USDT' | 'EURC' | 'XLM';
    };

    const {
      amount,
      walletPublicKey,
      network,
      idempotencyKey,
      treeCount = 1,
      asset = 'USDC',
      slippageTolerance,
      regionId,
      partnerSlug,
    } = body;

    if (!amount || amount <= 0) {
      return NextResponse.json({ error: 'Invalid donation amount' }, { status: 400 });
    }

    if (!walletPublicKey || !network || !idempotencyKey) {
      return NextResponse.json({ error: 'Missing required parameters' }, { status: 400 });
    }

    if (treeCount < 1 || treeCount > MAX_BATCH_TREES) {
      return NextResponse.json(
        { error: `Tree count must be between 1 and ${MAX_BATCH_TREES}` },
        { status: 400 }
      );
    }

    if (!['USDC', 'USDT', 'EURC', 'XLM'].includes(asset)) {
      return NextResponse.json(
        { error: 'Unsupported asset (expected USDC, USDT, EURC, or XLM)' },
        { status: 400 }
      );
    }

    let partnerAddress: string | undefined;
    if (partnerSlug !== undefined) {
      if (
        typeof partnerSlug !== 'string' ||
        regionId ||
        network !== networkConfig.network ||
        amount !== 1 ||
        !Number.isInteger(treeCount)
      ) {
        return NextResponse.json(
          { error: 'Invalid partner sponsorship parameters' },
          { status: 400 }
        );
      }
      partnerAddress = (await getPartnerFundingAddress(partnerSlug, network)) ?? undefined;
      if (!partnerAddress)
        return NextResponse.json(
          { error: 'Partner funding is unavailable on this network' },
          { status: 409 }
        );
    }

    // Serialize per-wallet transaction building to prevent sequence/nonce collisions
    const result = await withWalletLock(
      walletPublicKey,
      () =>
        buildDonationTransaction(
          amount,
          walletPublicKey,
          network,
          idempotencyKey,
          treeCount,
          asset,
          slippageTolerance,
          regionId,
          partnerAddress
        ),
      { ttlMs: 15_000, retryCount: 15, retryDelayMs: 100 }
    );

    const perTreeAllocation = calculateDonationAllocation(amount);
    const allocation = {
      perTree: perTreeAllocation,
      total: {
        total: parseFloat((perTreeAllocation.total * treeCount).toFixed(7)),
        planting: parseFloat((perTreeAllocation.planting * treeCount).toFixed(7)),
        buffer: parseFloat((perTreeAllocation.buffer * treeCount).toFixed(7)),
      },
      treeCount,
    };

    return NextResponse.json({ ...result, allocation });
  } catch (error) {
    logger.error('[api:build-donation] Error building donation transaction', { error });
    const errorMessage = error instanceof Error ? error.message : 'Failed to build transaction';
    // 409 for lock acquisition failures (nonce collision prevention)
    const status =
      errorMessage.includes('acquire lock') || errorMessage.includes('Failed to acquire')
        ? 409
        : 500;
    return NextResponse.json({ error: errorMessage }, { status });
  }
}
