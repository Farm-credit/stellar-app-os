/**
 * POST /api/anchor/naira-payout
 *
 * Initiates a USDC -> local-currency farmer payout through the configured Stellar anchor.
 * Supports two modes:
 *   - SEP-31 direct payment (programmatic, for backend-initiated payouts)
 *   - SEP-24 interactive withdrawal (returns a URL the farmer opens)
 *
 * The caller is responsible for submitting the actual Stellar payment transaction
 * to the address returned by SEP-31, or directing the farmer to the SEP-24 URL.
 */

import { NextResponse } from 'next/server';
import { z } from 'zod';
import {
  fetchStellarToml,
  getAnchorQuote,
  initiateSep24Withdrawal,
  initiateSep31Payout,
  OFF_RAMP_CURRENCIES,
  SUPPORTED_OFFRAMP_CURRENCIES,
} from '@/lib/stellar/anchor-payout';
import type { Sep31PayoutRequest } from '@/lib/stellar/anchor-payout';
import { buildTrackerFromAnchorStatus, normalizeAnchorStatus } from '@/lib/stellar/offramp-tracker';
import { registerAnchorOffRampPayout } from '@/lib/farmers/paymentProcessing';
import { FUNDABLE_HOME_DOMAIN } from '@/lib/config/fundable';
import { PlanterBlacklistedError } from '@/lib/planter-blacklist/errors';
import { assertAddressAllowedForEscrow } from '@/lib/planter-blacklist/service';
import Stripe from 'stripe';

const requestSchema = z.object({
  farmerPublicKey: z.string().min(1),
  farmerId: z.string().min(1).optional(),
  farmerName: z.string().min(1).optional(),
  usdcAmount: z.number().positive(),
  offRampMethod: z.enum(['mobile_money', 'bank_transfer']),
  sep10Jwt: z.string().min(1).optional(),
  mode: z.enum(['stripe', 'sep24', 'sep31']).optional().default('sep31'),
  currency: z.enum(['NGN', 'KES', 'GHS']).optional().default('NGN'),
  mobileNumber: z.string().min(1).optional(),
  bankAccountNumber: z.string().min(1).optional(),
  bankCode: z.string().min(1).optional(),
  quoteId: z.string().optional(),
  payoutId: z.string().min(1).optional(),
});

export async function POST(request: Request) {
  try {
    const parsed = requestSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Invalid request body', issues: parsed.error.flatten().fieldErrors },
        { status: 400 }
      );
    }
    const body = parsed.data;

    const {
      farmerPublicKey,
      usdcAmount,
      offRampMethod,
      sep10Jwt,
      mode = 'sep31',
      currency = 'NGN',
      mobileNumber,
      bankAccountNumber,
      bankCode,
      quoteId,
    } = body;

    // -- Validate required fields -------------------------------------------------
    if (!farmerPublicKey || !usdcAmount || !offRampMethod || (mode !== 'stripe' && !sep10Jwt)) {
      return NextResponse.json(
        { error: 'Missing required fields: farmerPublicKey, usdcAmount, offRampMethod, sep10Jwt' },
        { status: 400 }
      );
    }

    if (!SUPPORTED_OFFRAMP_CURRENCIES.includes(currency)) {
      return NextResponse.json(
        {
          error: `Unsupported currency: ${String(currency)}. Supported: ${SUPPORTED_OFFRAMP_CURRENCIES.join(', ')}`,
        },
        { status: 400 }
      );
    }

    const currencyConfig = OFF_RAMP_CURRENCIES[currency];

    if (usdcAmount <= 0) {
      return NextResponse.json({ error: 'usdcAmount must be positive' }, { status: 400 });
    }

    if (offRampMethod === 'mobile_money' && !mobileNumber) {
      return NextResponse.json(
        { error: 'mobileNumber is required for mobile_money off-ramp' },
        { status: 400 }
      );
    }

    if (offRampMethod === 'bank_transfer' && (!bankAccountNumber || !bankCode)) {
      return NextResponse.json(
        { error: 'bankAccountNumber and bankCode are required for bank_transfer off-ramp' },
        { status: 400 }
      );
    }

    // ── Blacklist guard (Issue #2022) ────────────────────────────────────────
    // Blacklisted addresses are blocked from new escrow disbursements/payouts.
    try {
      await assertAddressAllowedForEscrow(farmerPublicKey);
    } catch (error) {
      if (error instanceof PlanterBlacklistedError) {
        return NextResponse.json(
          {
            success: false,
            error: error.message,
            code: 'PLANTER_BLACKLISTED',
          },
          { status: 403 }
        );
      }
      throw error;
    }

    console.log(
      '[AUDIT] naira_payout initiated',
      JSON.stringify({
        actor: farmerPublicKey,
        mode,
        currency,
        usdcAmount,
        offRampMethod,
        hasQuoteId: Boolean(quoteId),
        timestamp: new Date().toISOString(),
        ip: request.headers.get('x-forwarded-for') || null,
      })
    );

    // -- Stripe credit card sponsorship -------------------------------------------
    if (mode === 'stripe') {
      if (!process.env.STRIPE_SECRET_KEY) {
        return NextResponse.json({ error: 'STRIPE_SECRET_KEY is not configured' }, { status: 500 });
      }

      const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);
      const paymentIntent = await stripe.paymentIntents.create({
        amount: Math.round(usdcAmount * 100),
        currency: 'usd',
        metadata: {
          farmerPublicKey,
          usdcAmount: usdcAmount.toString(),
          offRampMethod,
          currency,
          sep10Jwt: sep10Jwt ?? '',
          mobileNumber: mobileNumber ?? '',
          bankAccountNumber: bankAccountNumber ?? '',
          bankCode: bankCode ?? '',
          quoteId: quoteId ?? '',
        },
      });

      return NextResponse.json({
        mode: 'stripe',
        clientSecret: paymentIntent.client_secret,
        // The payout will be initiated upon payment confirmation via a webhook.
      });
    }

    // Non-stripe modes require a valid SEP-10 JWT.
    const anchorJwt = sep10Jwt ?? '';

    // -- Discover anchor endpoints from stellar.toml ------------------------------
    const anchorHomeDomain = FUNDABLE_HOME_DOMAIN;
    const usdcIssuer = process.env.NEXT_PUBLIC_USDC_ISSUER ?? '';
    const usdcAssetCode = 'USDC';

    const toml = await fetchStellarToml(anchorHomeDomain);

    // -- Fetch quote if not supplied ----------------------------------------------
    let resolvedQuoteId = quoteId;
    let ngnQuote = null;

    if (toml.ANCHOR_QUOTE_SERVER && !resolvedQuoteId) {
      try {
        ngnQuote = await getAnchorQuote(
          toml.ANCHOR_QUOTE_SERVER,
          usdcAmount,
          usdcIssuer,
          anchorJwt,
          currency
        );
        resolvedQuoteId = ngnQuote.quoteId || undefined;
      } catch {
        // Quote server optional - continue without it
      }
    }

    const destination = {
      channel: (offRampMethod === 'mobile_money' ? 'payment_app' : 'bank_transfer') as
        | 'payment_app'
        | 'bank_transfer',
      ...(offRampMethod === 'mobile_money'
        ? {
            paymentApp: {
              provider: (currency === 'KES' ? 'm_pesa' : 'flutterwave') as
                | 'm_pesa'
                | 'flutterwave',
              accountIdentifier: mobileNumber!,
              recipientName: body.farmerName ?? 'Farmer',
            },
          }
        : {
            bank: {
              rail: (currency === 'NGN' ? 'nuban' : 'swift') as 'nuban' | 'swift',
              accountHolderName: body.farmerName ?? 'Farmer',
              accountNumber: bankAccountNumber!,
              bankName: bankCode ?? 'Bank',
              bankCode,
              country: currencyConfig.countryCode,
            },
          }),
    };

    // -- Execute the chosen payout mode -------------------------------------------
    if (mode === 'sep24') {
      if (!toml.TRANSFER_SERVER_SEP0024) {
        return NextResponse.json(
          { error: 'Anchor does not support SEP-24 (TRANSFER_SERVER_SEP0024 missing)' },
          { status: 502 }
        );
      }

      const result = await initiateSep24Withdrawal(
        toml.TRANSFER_SERVER_SEP0024,
        farmerPublicKey,
        usdcAmount,
        usdcAssetCode,
        anchorJwt,
        resolvedQuoteId
      );

      const payoutId = body.payoutId ?? result.anchorTransactionId;
      registerAnchorOffRampPayout({
        payoutId,
        farmerId: body.farmerId ?? farmerPublicKey,
        farmerName: body.farmerName ?? 'Farmer',
        sourceAmount: usdcAmount,
        targetCurrency: currency,
        destination,
        anchorTransactionId: result.anchorTransactionId,
        initialStatus: normalizeAnchorStatus(result.status),
        statusMessage: 'Anchor interactive withdrawal initiated',
        narration: `Off-ramp via SEP-24 to ${currencyConfig.label}`,
      });

      return NextResponse.json({
        mode: 'sep24',
        payoutId,
        ...result,
        currency,
        quote: ngnQuote,
        tracker: buildTrackerFromAnchorStatus(result.status, { currency }),
      });
    }

    // Default: SEP-31 direct payment
    if (!toml.DIRECT_PAYMENT_SERVER) {
      return NextResponse.json(
        { error: 'Anchor does not support SEP-31 (DIRECT_PAYMENT_SERVER missing)' },
        { status: 502 }
      );
    }

    const sep31Request: Sep31PayoutRequest = {
      farmerPublicKey,
      usdcAmount,
      offRampMethod,
      currency,
      mobileNumber,
      bankAccountNumber,
      bankCode,
      sep10Jwt: anchorJwt,
      quoteId: resolvedQuoteId,
    };

    const result = await initiateSep31Payout(
      toml.DIRECT_PAYMENT_SERVER,
      sep31Request,
      usdcAssetCode,
      usdcIssuer,
      anchorJwt
    );

    const payoutId = body.payoutId ?? result.anchorTransactionId;
    registerAnchorOffRampPayout({
      payoutId,
      farmerId: body.farmerId ?? farmerPublicKey,
      farmerName: body.farmerName ?? 'Farmer',
      sourceAmount: usdcAmount,
      targetCurrency: currency,
      destination,
      anchorTransactionId: result.anchorTransactionId,
      initialStatus: normalizeAnchorStatus(result.status),
      statusMessage: 'Anchor payout initiated',
      narration: `Off-ramp via SEP-31 to ${currencyConfig.label}`,
    });

    return NextResponse.json({
      mode: 'sep31',
      payoutId,
      ...result,
      currency,
      currencyLabel: currencyConfig.label,
      quote: ngnQuote,
      tracker: buildTrackerFromAnchorStatus(result.status, { currency }),
    });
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
    console.error('[naira-payout] error:', error);
    console.log(
      '[AUDIT] naira_payout failed',
      JSON.stringify({
        error: error instanceof Error ? error.message : 'Unknown error',
        timestamp: new Date().toISOString(),
      })
    );
    const message = error instanceof Error ? error.message : 'Internal server error';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
