import { type NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import {
  listFarmerPayouts,
  processFarmerPayout,
  type InitiatePayoutRequest,
  type PayoutCurrency,
  type PayoutStatus,
} from '@/lib/farmers/paymentProcessing';

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const farmerId = searchParams.get('farmerId') || undefined;
    const status = (searchParams.get('status') as PayoutStatus) || undefined;
    const currency = (searchParams.get('currency') as PayoutCurrency) || undefined;
    const limit = searchParams.get('limit') ? parseInt(searchParams.get('limit')!, 10) : undefined;

    const payouts = listFarmerPayouts({ farmerId, status, currency, limit });

    return NextResponse.json({
      success: true,
      count: payouts.length,
      payouts,
    });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error.message || 'Failed to list farmer payments' },
      { status: 500 }
    );
  }
}

const destinationSchema = z.object({
  channel: z.enum(['crypto_wallet', 'bank_transfer', 'payment_app']),
  crypto: z
    .object({
      stellarAddress: z.string().min(1),
      memoType: z.enum(['text', 'id', 'hash']).optional(),
      memo: z.string().optional(),
      network: z.enum(['mainnet', 'testnet']).optional(),
    })
    .optional(),
  bank: z
    .object({
      rail: z.enum(['ach', 'sepa', 'faster_payments', 'nuban', 'swift']),
      accountHolderName: z.string().min(1),
      accountNumber: z.string().min(1),
      bankName: z.string().min(1),
      routingNumber: z.string().optional(),
      bankCode: z.string().optional(),
      country: z.string().min(1),
    })
    .optional(),
  paymentApp: z
    .object({
      provider: z.enum([
        'm_pesa',
        'chipper_cash',
        'flutterwave',
        'paystack',
        'paypal',
        'venmo',
        'revolut',
      ]),
      accountIdentifier: z.string().min(1),
      providerReference: z.string().optional(),
      recipientName: z.string().min(1),
    })
    .optional(),
});

const createPayoutSchema = z.object({
  farmerId: z.string().min(1),
  farmerName: z.string().min(1),
  projectId: z.string().optional(),
  quoteId: z.string().optional(),
  sourceCurrency: z.enum(['USD', 'USDC', 'XLM']),
  sourceAmount: z.number().positive(),
  targetCurrency: z.enum([
    'XLM',
    'USDC',
    'EURC',
    'NGNT',
    'USD',
    'EUR',
    'GBP',
    'NGN',
    'KES',
    'GHS',
    'BRL',
    'INR',
    'PHP',
  ]),
  destination: destinationSchema,
  idempotencyKey: z.string().optional(),
  narration: z.string().optional(),
});

export async function POST(request: NextRequest) {
  try {
    const parsed = createPayoutSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json(
        { success: false, error: 'Invalid payout request', issues: parsed.error.flatten().fieldErrors },
        { status: 400 }
      );
    }
    const body = parsed.data as InitiatePayoutRequest;

    const payout = processFarmerPayout(body);

    return NextResponse.json(
      {
        success: true,
        message: `Payout successfully processed to ${body.farmerName}`,
        payout,
      },
      { status: 201 }
    );
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error.message || 'Failed to process farmer payout' },
      { status: 400 }
    );
  }
}
