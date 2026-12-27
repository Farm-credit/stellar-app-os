import { NextResponse } from 'next/server';
import { z } from 'zod';
import {
  normalizeMarketplaceNetwork,
  submitMarketplacePurchase,
} from '@/lib/marketplace/purchase-service';
import {
  MARKETPLACE_NO_STORE_HEADERS,
  marketplaceErrorResponse,
  parseJsonBody,
} from '@/lib/marketplace/purchase-http';

export const runtime = 'nodejs';

const SubmitRequestSchema = z.object({
  signedXdr: z.string().min(1).optional(),
  signedTransactionXdr: z.string().min(1).optional(),
  signedTransaction: z.string().min(1).optional(),
  xdr: z.string().min(1).optional(),
  idempotencyKey: z.string().min(1).max(120).optional(),
  listingId: z.union([z.string().min(1), z.number().int().nonnegative()]).optional(),
  projectId: z.string().min(1).optional(),
  quantity: z.coerce
    .number()
    .refine((value) => Number.isFinite(value) && value > 0, {
      message: 'Purchase quantity must be greater than zero.',
    })
    .optional(),
  buyerPublicKey: z.string().min(1).optional(),
  walletPublicKey: z.string().min(1).optional(),
  network: z.enum(['testnet', 'mainnet']).optional(),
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

    const parsed = SubmitRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: parsed.error.issues[0]?.message ?? 'Invalid marketplace submission request.',
          code: 'INVALID_REQUEST',
        },
        { status: 400, headers: MARKETPLACE_NO_STORE_HEADERS }
      );
    }

    const body = parsed.data;
    const signedXdr =
      body.signedXdr ?? body.signedTransactionXdr ?? body.signedTransaction ?? body.xdr;
    if (!signedXdr) {
      return NextResponse.json(
        { error: 'Signed transaction XDR is required.', code: 'SUBMISSION_FAILED' },
        { status: 400, headers: MARKETPLACE_NO_STORE_HEADERS }
      );
    }

    const response = await submitMarketplacePurchase({
      signedXdr,
      idempotencyKey: body.idempotencyKey,
      listingId: body.listingId !== undefined ? String(body.listingId) : undefined,
      projectId: body.projectId,
      quantity: body.quantity,
      buyerPublicKey: body.buyerPublicKey ?? body.walletPublicKey,
      network: normalizeMarketplaceNetwork(body.network),
      transactionOptions: { timeoutMs: 0, pollIntervalMs: 0 },
    });

    return NextResponse.json(response, { headers: MARKETPLACE_NO_STORE_HEADERS });
  } catch (error) {
    return marketplaceErrorResponse(error);
  }
}
