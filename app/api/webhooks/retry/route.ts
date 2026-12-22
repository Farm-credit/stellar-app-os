import { type NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { isAdminRequest } from '@/lib/auth/admin';
import { getPool } from '@/lib/db/client';
import { retryDelivery } from '@/lib/webhook/dispatch';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const retryRequestSchema = z.object({
  deliveryId: z.union([z.number(), z.string()]).optional(),
  eventId: z.union([z.number(), z.string()]).optional(),
  idempotencyKey: z.string().trim().min(1).max(255).optional(),
  force: z.boolean().optional(),
});

interface RetryResponsePayload {
  success: boolean;
  deliveryId: number;
  eventId: string;
  status: string;
  attemptCount: number;
  maxAttempts: number;
  httpStatus: number | null;
  nextAttemptAt: Date | string | null;
  errorMessage: string | null;
  idempotencyKey: string;
  replayed?: boolean;
}

const IDEMPOTENCY_TTL_MS = 5 * 60_000;
const idempotencyCache = new Map<string, { expiresAt: number; payload: RetryResponsePayload }>();

function pruneExpiredIdempotencyEntries(now: number): void {
  for (const [key, entry] of idempotencyCache.entries()) {
    if (entry.expiresAt <= now) {
      idempotencyCache.delete(key);
    }
  }
}

export function clearRetryIdempotencyCache(): void {
  idempotencyCache.clear();
}

/**
 * Manually retry a single webhook delivery (used by the admin webhook viewer).
 *
 * Body: { deliveryId: number, idempotencyKey?: string, force?: boolean }
 * Legacy callers may send { eventId } with the numeric delivery id.
 * Callers may also pass an `Idempotency-Key` HTTP header.
 */
export async function POST(request: NextRequest): Promise<NextResponse> {
  if (!(await isAdminRequest())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const parsed = retryRequestSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: 'Invalid request body',
        details: parsed.error.issues.map((issue) => ({
          path: issue.path.join('.'),
          message: issue.message,
        })),
      },
      { status: 400 }
    );
  }

  const rawId = parsed.data.deliveryId ?? parsed.data.eventId;
  const deliveryId = Number(rawId);

  if (rawId === undefined || rawId === null || !Number.isInteger(deliveryId) || deliveryId <= 0) {
    return NextResponse.json({ error: 'A numeric deliveryId is required' }, { status: 400 });
  }

  const headerKey = request.headers.get('idempotency-key')?.trim();
  const idempotencyKey = headerKey || parsed.data.idempotencyKey;

  const now = Date.now();
  pruneExpiredIdempotencyEntries(now);

  if (idempotencyKey) {
    const cached = idempotencyCache.get(idempotencyKey);
    if (cached && cached.expiresAt > now) {
      return NextResponse.json({ ...cached.payload, replayed: true }, { status: 200 });
    }
  }

  try {
    const delivery = await retryDelivery(getPool(), deliveryId, {
      idempotencyKey,
      force: parsed.data.force ?? true,
    });

    if (!delivery) {
      return NextResponse.json(
        { error: 'Delivery not found or no longer retryable' },
        { status: 404 }
      );
    }

    const effectiveKey = idempotencyKey ?? delivery.event_id;
    const responsePayload: RetryResponsePayload = {
      success: delivery.status === 'success',
      deliveryId: delivery.id,
      eventId: delivery.event_id,
      status: delivery.status,
      attemptCount: delivery.attempt_count,
      maxAttempts: delivery.max_attempts,
      httpStatus: delivery.http_status,
      nextAttemptAt: delivery.next_attempt_at,
      errorMessage: delivery.error_message,
      idempotencyKey: effectiveKey,
    };

    if (idempotencyKey) {
      idempotencyCache.set(idempotencyKey, {
        expiresAt: now + IDEMPOTENCY_TTL_MS,
        payload: responsePayload,
      });
    }

    return NextResponse.json(responsePayload, { status: 200 });
  } catch (error) {
    console.error('Webhook retry error:', error);
    return NextResponse.json(
      {
        error: 'Failed to retry webhook',
        details: error instanceof Error ? error.message : 'Unknown error',
      },
      { status: 500 }
    );
  }
}
