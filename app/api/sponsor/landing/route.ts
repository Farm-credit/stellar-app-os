import { NextRequest, NextResponse } from 'next/server';
import {
  getBenefactorConfigByWallet,
  saveBenefactorConfig,
} from '@/lib/api/benefactor-landing';
import type { BenefactorLandingConfig } from '@/lib/types/benefactor-landing';

export async function GET(request: NextRequest) {
  const wallet = request.nextUrl.searchParams.get('wallet')?.trim();
  if (!wallet) {
    return NextResponse.json(
      { error: 'Query parameter "wallet" is required.' },
      { status: 400 }
    );
  }

  const config = getBenefactorConfigByWallet(wallet);
  if (!config) {
    return NextResponse.json(
      { error: 'No benefactor landing configuration found for this wallet.' },
      { status: 404 }
    );
  }

  return NextResponse.json({ config }, { status: 200 });
}

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json()) as Partial<BenefactorLandingConfig> & {
      walletAddress?: string;
    };

    const walletAddress = body.walletAddress?.trim() ?? '';
    const result = saveBenefactorConfig(walletAddress, {
      brandName: body.brandName,
      brandSlug: body.brandSlug,
      logoUrl: body.logoUrl,
      coverImageUrl: body.coverImageUrl,
      description: body.description,
      introduction: body.introduction,
      websiteUrl: body.websiteUrl,
      primaryColor: body.primaryColor,
      isPublished: body.isPublished,
    });

    if (!result.success) {
      return NextResponse.json(
        { success: false, error: result.error },
        { status: 400 }
      );
    }

    return NextResponse.json(
      { success: true, config: result.config },
      { status: 200 }
    );
  } catch (err) {
    console.warn('[BenefactorLanding API] Failed to parse POST request body:', err);
    return NextResponse.json(
      { success: false, error: 'Invalid JSON request body.' },
      { status: 400 }
    );
  }
}
