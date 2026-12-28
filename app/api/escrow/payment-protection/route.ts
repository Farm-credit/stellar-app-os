import { NextResponse } from 'next/server';
import {
  evaluatePaymentProtection,
  type VerificationStatus,
} from '@/lib/escrow/payment-protection';
import { stellarAddressSchema } from '@/lib/planter-blacklist/schemas';
import { PlanterBlacklistedError } from '@/lib/planter-blacklist/errors';
import { assertAddressAllowedForEscrow } from '@/lib/planter-blacklist/service';

const statuses: VerificationStatus[] = ['pending', 'verified', 'retired'];

interface PaymentProtectionBody {
  verificationStatus?: string;
  verificationPeriodEndsAt?: string;
  recipientAddress?: string;
  planterAddress?: string;
  farmerAddress?: string;
}

export async function POST(request: Request): Promise<NextResponse> {
  let body: PaymentProtectionBody;
  try {
    body = (await request.json()) as PaymentProtectionBody;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON request body' }, { status: 400 });
  }

  if (!statuses.includes(body.verificationStatus as VerificationStatus)) {
    return NextResponse.json(
      { error: 'verificationStatus must be pending, verified, or retired' },
      { status: 400 }
    );
  }
  if (!body.verificationPeriodEndsAt) {
    return NextResponse.json(
      { error: 'verificationPeriodEndsAt is required' },
      { status: 400 }
    );
  }

  const rawRecipient = body.recipientAddress ?? body.planterAddress ?? body.farmerAddress;
  if (rawRecipient !== undefined) {
    const parsed = stellarAddressSchema.safeParse(rawRecipient);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'recipientAddress must be a valid Stellar public key' },
        { status: 400 }
      );
    }
    try {
      await assertAddressAllowedForEscrow(parsed.data);
    } catch (error) {
      if (error instanceof PlanterBlacklistedError) {
        return NextResponse.json(
          {
            error: error.message,
            code: error.code,
            reasonCode: error.reasonCode,
            blacklisted: true,
          },
          { status: 403 }
        );
      }
      throw error;
    }
  }

  try {
    return NextResponse.json(
      evaluatePaymentProtection({
        verificationStatus: body.verificationStatus as VerificationStatus,
        verificationPeriodEndsAt: body.verificationPeriodEndsAt,
      }),
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Invalid payment protection request' },
      { status: 400 }
    );
  }
}
