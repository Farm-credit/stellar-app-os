import { NextRequest, NextResponse } from 'next/server';
import { getBenefactorLandingPage } from '@/lib/api/benefactor-landing';

interface RouteContext {
  params: Promise<{ brand: string }>;
}

export async function GET(request: NextRequest, context: RouteContext) {
  const { brand } = await context.params;
  const includeDraft = request.nextUrl.searchParams.get('preview') === 'true';

  const data = getBenefactorLandingPage(brand, {
    requirePublished: !includeDraft,
  });

  if (!data) {
    return NextResponse.json(
      { error: `Benefactor landing page "${brand}" was not found or is not published.` },
      { status: 404 }
    );
  }

  return NextResponse.json({ data }, { status: 200 });
}
