import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createHash, randomBytes } from 'crypto';
import { prisma } from '@/lib/prisma';

const RESEND_COOLDOWN_MS = 60 * 1000; // 60 seconds between resends
const TOKEN_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

const resendSchema = z.object({
  email: z.string().email(),
});

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export async function POST(request: Request) {
  try {
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json(
        { error: 'invalid_request', message: 'Invalid JSON body' },
        { status: 400 }
      );
    }

    const parsed = resendSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: 'validation_error',
          message: 'A valid email address is required',
          details: parsed.error.flatten(),
        },
        { status: 400 }
      );
    }

    const email = parsed.data.email.toLowerCase();

    const user = await prisma.user.findUnique({
      where: { email },
      select: { id: true, email: true, emailVerified: true },
    });

    // Do not leak whether an account exists.
    if (!user) {
      return NextResponse.json(
        { success: true, message: 'Verification email sent!' },
        { status: 200 }
      );
    }

    if (user.emailVerified) {
      return NextResponse.json(
        { error: 'already_verified', message: 'Email is already verified' },
        { status: 409 }
      );
    }

    // Enforce resend rate limit based on the most recent token for this user.
    const latestToken = await prisma.emailVerificationToken.findFirst({
      where: { userId: user.id },
      orderBy: { createdAt: 'desc' },
      select: { createdAt: true },
    });

    if (latestToken) {
      const elapsed = Date.now() - latestToken.createdAt.getTime();
      if (elapsed < RESEND_COOLDOWN_MS) {
        const retryAfterSeconds = Math.ceil((RESEND_COOLDOWN_MS - elapsed) / 1000);
        return NextResponse.json(
          {
            error: 'rate_limited',
            message: 'Please wait before requesting another verification email',
            retryAfter: retryAfterSeconds,
          },
          {
            status: 429,
            headers: { 'Retry-After': String(retryAfterSeconds) },
          }
        );
      }
    }

    const rawToken = randomBytes(32).toString('hex');
    const tokenHash = hashToken(rawToken);
    const expiresAt = new Date(Date.now() + TOKEN_TTL_MS);

    // Invalidate all prior tokens and issue a new one atomically.
    await prisma.$transaction([
      prisma.emailVerificationToken.updateMany({
        where: { userId: user.id, usedAt: null },
        data: { usedAt: new Date() },
      }),
      prisma.emailVerificationToken.create({
        data: {
          userId: user.id,
          email: user.email,
          tokenHash,
          expiresAt,
        },
      }),
    ]);

    // In a production system, the raw token would be emailed to the user here.
    // It is never persisted in plaintext.

    return NextResponse.json(
      { success: true, message: 'Verification email sent!' },
      { status: 200 }
    );
  } catch {
    return NextResponse.json(
      { error: 'server_error', message: 'Failed to resend email' },
      { status: 500 }
    );
  }
}