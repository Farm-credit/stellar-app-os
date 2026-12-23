/**
 * Single forest health newsletter edition (#1703).
 * GET    — read
 * PUT    — replace content (drafts and scheduled editions only)
 * PATCH  — { action: 'schedule', scheduledFor } | { action: 'unschedule' }
 * DELETE — remove a draft or scheduled edition
 */
import { NextResponse } from 'next/server';
import { isAdminRequest } from '@/lib/auth/admin';
import { getPool } from '@/lib/db/client';
import {
  failure,
  forbidden,
  invalid,
  isUuid,
  NO_STORE,
  notFound,
} from '@/lib/newsletter/forest-health/http';
import {
  newsletterActionSchema,
  newsletterContentSchema,
} from '@/lib/newsletter/forest-health/schema';
import {
  applyNewsletterAction,
  deleteNewsletter,
  getNewsletter,
  updateNewsletter,
} from '@/lib/newsletter/forest-health/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface RouteParams {
  params: Promise<{ id: string }>;
}

async function authorisedId({ params }: RouteParams): Promise<string | NextResponse> {
  if (!(await isAdminRequest())) return forbidden();
  const { id } = await params;
  return isUuid(id) ? id : notFound();
}

export async function GET(_request: Request, context: RouteParams) {
  const id = await authorisedId(context);
  if (typeof id !== 'string') return id;
  try {
    const newsletter = await getNewsletter(getPool(), id);
    return newsletter ? NextResponse.json({ newsletter }, { headers: NO_STORE }) : notFound();
  } catch (error) {
    return failure(error, 'Unable to load the newsletter.');
  }
}

export async function PUT(request: Request, context: RouteParams) {
  const id = await authorisedId(context);
  if (typeof id !== 'string') return id;
  const parsed = newsletterContentSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return invalid(parsed.error);
  try {
    const newsletter = await updateNewsletter(getPool(), id, parsed.data);
    return newsletter ? NextResponse.json({ newsletter }, { headers: NO_STORE }) : notFound();
  } catch (error) {
    return failure(error, 'Unable to save the newsletter.');
  }
}

export async function PATCH(request: Request, context: RouteParams) {
  const id = await authorisedId(context);
  if (typeof id !== 'string') return id;
  const parsed = newsletterActionSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return invalid(parsed.error);
  try {
    const newsletter = await applyNewsletterAction(getPool(), id, parsed.data);
    return newsletter ? NextResponse.json({ newsletter }, { headers: NO_STORE }) : notFound();
  } catch (error) {
    return failure(error, 'Unable to update the newsletter.');
  }
}

export async function DELETE(_request: Request, context: RouteParams) {
  const id = await authorisedId(context);
  if (typeof id !== 'string') return id;
  try {
    return (await deleteNewsletter(getPool(), id))
      ? new NextResponse(null, { status: 204, headers: NO_STORE })
      : notFound();
  } catch (error) {
    return failure(error, 'Unable to delete the newsletter.');
  }
}
