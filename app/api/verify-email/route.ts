import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createHash } from 'crypto';
import { prisma } from '@/lib/prisma';

const verifyEmailSchema = z.object({
  token: z.string().min(1, 'Token is missing'),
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
        { error: 'invalid_request', message: 'Invalid request body.' },
        { status: 400 }
      );
    }

    const parsed = verifyEmailSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'missing', message: 'Token is missing' },
        { status: 400 }
      );
    }

    const { token } = parsed.data;
    const tokenHash = hashToken(token);

    const record = await prisma.emailVerificationToken.findUnique({
      where: { tokenHash },
    });

    if (!record) {
      return NextResponse.json({ error: 'invalid', message: 'Token is invalid.' }, { status: 400 });
    }

    if (record.usedAt) {
      return NextResponse.json({ error: 'invalid', message: 'Token is invalid.' }, { status: 400 });
    }

    if (record.expiresAt.getTime() < Date.now()) {
      return NextResponse.json(
        { error: 'expired', message: 'Token has expired.' },
        { status: 400 }
      );
    }

    await prisma.$transaction([
      prisma.emailVerificationToken.update({
        where: { id: record.id },
        data: { usedAt: new Date() },
      }),
      prisma.user.update({
        where: { id: record.userId },
        data: { emailVerified: true },
      }),
    ]);

    return NextResponse.json(
      { success: true, message: 'Email verified successfully' },
      { status: 200 }
    );
  } catch {
    return NextResponse.json(
      { error: 'server_error', message: 'Internal server error' },
      { status: 500 }
    );
  }
}