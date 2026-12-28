/**
 * One-click opt-out from seasonal tree update emails (#1628).
 * GET/POST /api/sponsor/seasonal-updates/unsubscribe?email=&token=
 *
 * The signed token binds the sponsor email, so a link can only unsubscribe its
 * own recipient. POST supports RFC 8058 one-click unsubscribe.
 */
import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { setSeasonalUpdatePreference } from '@/lib/sponsorship/seasonal-update';
import { verifySeasonalUpdateUnsubscribeToken } from '@/lib/sponsorship/seasonal-update-unsubscribe';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const querySchema = z.object({ email: z.email().max(254), token: z.string().min(1) });

function htmlPage(title: string, message: string, status: number): NextResponse {
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/><title>${title}</title></head><body style="font-family:system-ui,sans-serif;margin:0;padding:48px 24px;color:#1f2937;"><main style="max-width:32rem;margin:0 auto;"><h1 style="font-size:1.5rem;">${title}</h1><p style="line-height:1.6;">${message}</p></main></body></html>`;
  return new NextResponse(html, {
    status,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'private, no-store',
    },
  });
}

function handle(request: NextRequest): NextResponse {
  const params = request.nextUrl.searchParams;
  const parsed = querySchema.safeParse({
    email: params.get('email') ?? '',
    token: params.get('token') ?? '',
  });
  if (!parsed.success) {
    return htmlPage(
      'Invalid unsubscribe link',
      'This link is incomplete. You can change how often you receive seasonal tree updates, or opt out, in your account settings.',
      400
    );
  }
  if (!verifySeasonalUpdateUnsubscribeToken(parsed.data.email, parsed.data.token)) {
    return htmlPage(
      'Unsubscribe link expired',
      'This unsubscribe link is not valid. You can change how often you receive seasonal tree updates, or opt out, in your account settings.',
      401
    );
  }

  setSeasonalUpdatePreference(parsed.data.email, 'off');
  return htmlPage(
    'You are unsubscribed',
    'You will no longer receive seasonal tree update emails. Other notifications are unaffected. You can turn updates back on at any time in your account settings.',
    200
  );
}

export function GET(request: NextRequest): NextResponse {
  return handle(request);
}

export function POST(request: NextRequest): NextResponse {
  return handle(request);
}
