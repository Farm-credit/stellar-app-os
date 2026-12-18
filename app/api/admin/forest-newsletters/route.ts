/**
 * Admin CMS for the monthly forest health newsletter (#1703).
 * GET  /api/admin/forest-newsletters — list editions
 * POST /api/admin/forest-newsletters — create a draft edition
 */
import { NextResponse } from 'next/server';
import { isAdminRequest } from '@/lib/auth/admin';
import { getPool } from '@/lib/db/client';
import { failure, forbidden, invalid, NO_STORE } from '@/lib/newsletter/forest-health/http';
import { newsletterContentSchema } from '@/lib/newsletter/forest-health/schema';
import { createNewsletter, listNewsletters } from '@/lib/newsletter/forest-health/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  if (!(await isAdminRequest())) return forbidden();
  try {
    return NextResponse.json(
      { newsletters: await listNewsletters(getPool()) },
      { headers: NO_STORE }
    );
  } catch (error) {
    return failure(error, 'Unable to load newsletters.');
  }
}

export async function POST(request: Request) {
  if (!(await isAdminRequest())) return forbidden();
  const parsed = newsletterContentSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return invalid(parsed.error);
  try {
    const newsletter = await createNewsletter(getPool(), parsed.data);
    return NextResponse.json({ newsletter }, { status: 201, headers: NO_STORE });
  } catch (error) {
    return failure(error, 'Unable to save the newsletter.');
  }
}
