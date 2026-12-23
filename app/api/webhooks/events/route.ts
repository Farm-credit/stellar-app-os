import { type NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { isAdminRequest } from '@/lib/auth/admin';
import { getPool } from '@/lib/db/client';
import type { WebhookEvent } from '@/lib/types/webhook';
import { listDeliveries, type WebhookDeliveryWithEndpointRow } from '@/lib/webhook/repository';
import type { DeliveryStatus } from '@/lib/webhook/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const querySchema = z.object({
  status: z.enum(['pending', 'retrying', 'success', 'failed', 'all']).optional(),
  eventType: z.string().trim().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  page: z.coerce.number().int().min(1).optional(),
  offset: z.coerce.number().int().min(0).optional(),
});

function toWebhookEvent(row: WebhookDeliveryWithEndpointRow): WebhookEvent {
  return {
    id: String(row.id),
    timestamp: new Date(row.created_at).toISOString(),
    eventType: row.event_type as WebhookEvent['eventType'],
    status: row.status,
    endpoint: row.endpoint_url ?? row.subscription_url ?? '',
    httpStatus: row.http_status,
    payload: row.payload,
    response: row.response_body,
    errorMessage: row.error_message,
    retryCount: row.attempt_count,
    maxRetries: row.max_attempts,
    nextRetryAt: row.next_attempt_at ? new Date(row.next_attempt_at).toISOString() : null,
  };
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  if (!(await isAdminRequest())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const searchParams = request.nextUrl.searchParams;
    const rawParams = {
      status: searchParams.get('status') ?? undefined,
      eventType: searchParams.get('eventType') ?? undefined,
      limit: searchParams.get('limit') ?? undefined,
      page: searchParams.get('page') ?? undefined,
      offset: searchParams.get('offset') ?? undefined,
    };

    const parsed = querySchema.safeParse(rawParams);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: 'Invalid query parameters',
          details: parsed.error.issues.map((issue) => ({
            path: issue.path.join('.'),
            message: issue.message,
          })),
        },
        { status: 400 }
      );
    }

    const { status, eventType, limit, page, offset } = parsed.data;
    const resolvedOffset = offset ?? ((page ?? 1) - 1) * limit;
    const resolvedPage = Math.floor(resolvedOffset / limit) + 1;

    const { deliveries, total } = await listDeliveries(getPool(), {
      status: status && status !== 'all' ? (status as DeliveryStatus) : undefined,
      eventType: eventType && eventType !== 'all' ? eventType : undefined,
      limit,
      offset: resolvedOffset,
    });

    const events = deliveries.map(toWebhookEvent);
    const totalPages = total === 0 ? 0 : Math.ceil(total / limit);

    return NextResponse.json(
      {
        events,
        total,
        pagination: {
          limit,
          offset: resolvedOffset,
          page: resolvedPage,
          totalPages,
          hasMore: resolvedOffset + events.length < total,
        },
        timestamp: new Date().toISOString(),
      },
      { status: 200 }
    );
  } catch (error) {
    console.error('Webhook events fetch error:', error);
    return NextResponse.json(
      {
        error: 'Failed to fetch webhook events',
        details: error instanceof Error ? error.message : 'Unknown error',
      },
      { status: 500 }
    );
  }
}
