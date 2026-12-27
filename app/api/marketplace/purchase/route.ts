import { randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import {
  buildMarketplacePurchaseQuote,
  normalizeMarketplaceNetwork,
} from '@/lib/marketplace/purchase-service';
import {
  MARKETPLACE_NO_STORE_HEADERS,
  marketplaceErrorResponse,
  parseJsonBody,
} from '@/lib/marketplace/purchase-http';

export const runtime = 'nodejs';

const PurchaseRequestSchema = z.object({
  listingId: z.union([z.string().min(1), z.number().int().nonnegative()]).optional(),
  projectId: z.string().min(1).optional(),
  quantity: z.coerce.number().refine((value) => Number.isFinite(value) && value > 0, {
    message: 'Purchase quantity must be greater than zero.',
  }),
  buyerPublicKey: z.string().min(1).optional(),
  walletPublicKey: z.string().min(1).optional(),
  publicKey: z.string().min(1).optional(),
  network: z.enum(['testnet', 'mainnet']).optional(),
  idempotencyKey: z.string().min(1).max(120).optional(),
  totalAmount: z.coerce.number().optional(),
});

export async function POST(request: Request) {
  try {
    const rawBody = await parseJsonBody(request);
    if (!rawBody) {
      return NextResponse.json(
        { error: 'Invalid JSON request body.' },
        { status: 400, headers: MARKETPLACE_NO_STORE_HEADERS }
      );
    }

    const parsed = PurchaseRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: parsed.error.issues[0]?.message ?? 'Invalid marketplace purchase request.',
          code: 'INVALID_REQUEST',
          issues: parsed.error.issues.map((issue) => ({
            path: issue.path.join('.'),
            message: issue.message,
          })),
        },
        { status: 400, headers: MARKETPLACE_NO_STORE_HEADERS }
      );
    }

    const body = parsed.data;
    const buyerPublicKey =
      body.buyerPublicKey?.trim() || body.walletPublicKey?.trim() || body.publicKey?.trim();
    if (!buyerPublicKey) {
      return NextResponse.json(
        { error: 'Buyer wallet address is required.', code: 'INVALID_BUYER' },
        { status: 400, headers: MARKETPLACE_NO_STORE_HEADERS }
      );
    }
    if (body.listingId === undefined && !body.projectId) {
      return NextResponse.json(
        { error: 'listingId or projectId is required.', code: 'INVALID_LISTING' },
        { status: 400, headers: MARKETPLACE_NO_STORE_HEADERS }
      );
    }

    const response = await buildMarketplacePurchaseQuote({
      listingId: body.listingId !== undefined ? String(body.listingId) : undefined,
      projectId: body.projectId,
      quantity: body.quantity,
      buyerPublicKey,
      network: normalizeMarketplaceNetwork(body.network),
      idempotencyKey: body.idempotencyKey ?? randomUUID(),
    });

    return NextResponse.json(response, { headers: MARKETPLACE_NO_STORE_HEADERS });
  } catch (error) {
    return marketplaceErrorResponse(error);
  }
}
