/**
 * Forest health newsletter unsubscribe (#1703).
 *
 * GET  — confirmation page with a button (link scanners that prefetch GET
 *        must not unsubscribe people).
 * POST — performs the opt-out. Also the RFC 8058 one-click target used by
 *        mail clients via the List-Unsubscribe-Post header.
 */
import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { getPool } from '@/lib/db/client';
import { optOutOfNewsletter } from '@/lib/newsletter/forest-health/store';
import { verifyUnsubscribeToken } from '@/lib/newsletter/forest-health/unsubscribe';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function escapeHtml(value: string): string {
  return value.replace(
    /[&<>'"]/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c
  );
}

function page(title: string, body: string, status = 200): NextResponse {
  return new NextResponse(
    `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" /><meta name="robots" content="noindex" /><title>${escapeHtml(title)}</title></head><body style="font-family:Arial,sans-serif;max-width:480px;margin:64px auto;padding:0 16px;color:#111827;"><h1 style="font-size:22px;">${escapeHtml(title)}</h1>${body}</body></html>`,
    {
      status,
      headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'private, no-store' },
    }
  );
}

const INVALID = () =>
  page('Link not valid', '<p>This unsubscribe link is invalid or has been altered.</p>', 400);

export function GET(request: NextRequest) {
  const wallet = request.nextUrl.searchParams.get('wallet') ?? '';
  const token = request.nextUrl.searchParams.get('token') ?? '';
  if (!verifyUnsubscribeToken(wallet, token)) return INVALID();
  return page(
    'Unsubscribe from the forest health newsletter?',
    `<p>You will stop receiving the monthly forest health newsletter. You can opt back in at any time from your notification settings.</p>
<form method="post"><input type="hidden" name="wallet" value="${escapeHtml(wallet)}" /><input type="hidden" name="token" value="${escapeHtml(token)}" /><button type="submit" style="padding:10px 18px;border:0;border-radius:6px;background:#047857;color:#fff;font-size:15px;cursor:pointer;">Unsubscribe</button></form>`
  );
}

export async function POST(request: NextRequest) {
  // Mail clients send the query-string link; the confirmation form posts fields.
  const form = await request.formData().catch(() => null);
  const field = (name: string) =>
    request.nextUrl.searchParams.get(name) ?? (form?.get(name)?.toString() || '');
  const wallet = field('wallet');
  const token = field('token');
  if (!verifyUnsubscribeToken(wallet, token)) return INVALID();
  try {
    await optOutOfNewsletter(getPool(), wallet);
  } catch {
    return page(
      'Something went wrong',
      '<p>We could not update your preferences. Please try again later.</p>',
      503
    );
  }
  return page(
    "You're unsubscribed",
    '<p>You will no longer receive the monthly forest health newsletter. You can opt back in at any time from your notification settings.</p>'
  );
}
