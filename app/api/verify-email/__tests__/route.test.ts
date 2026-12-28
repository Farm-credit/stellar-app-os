import { describe, it, expect, beforeEach, vi } from 'vitest';
import { NextRequest } from 'next/server';

// ---------------------------------------------------------------------------
// In-memory DB mock backing the verification token store
// ---------------------------------------------------------------------------
type TokenRow = {
  id: string;
  email: string;
  tokenHash: string;
  expiresAt: Date;
  usedAt: Date | null;
  invalidatedAt: Date | null;
  createdAt: Date;
};

type UserRow = {
  id: string;
  email: string;
  emailVerified: boolean;
  emailVerifiedAt: Date | null;
};

const db = {
  tokens: [] as TokenRow[],
  users: [] as UserRow[],
  reset() {
    this.tokens = [];
    this.users = [];
  },
};

let idCounter = 0;
const nextId = () => `id_${++idCounter}`;

// ---------------------------------------------------------------------------
// Mock the DB layer used by the routes
// ---------------------------------------------------------------------------
vi.mock('@/lib/db', () => {
  const prisma = {
    emailVerificationToken: {
      create: vi.fn(async ({ data }: { data: Partial<TokenRow> }) => {
        const row: TokenRow = {
          id: nextId(),
          email: data.email!,
          tokenHash: data.tokenHash!,
          expiresAt: data.expiresAt!,
          usedAt: data.usedAt ?? null,
          invalidatedAt: data.invalidatedAt ?? null,
          createdAt: data.createdAt ?? new Date(),
        };
        db.tokens.push(row);
        return row;
      }),
      findFirst: vi.fn(async ({ where }: { where: Record<string, unknown> }) => {
        return (
          db.tokens.find((t) => {
            if (where.tokenHash !== undefined && t.tokenHash !== where.tokenHash) return false;
            if (where.email !== undefined && t.email !== where.email) return false;
            if (where.usedAt === null && t.usedAt !== null) return false;
            if (where.invalidatedAt === null && t.invalidatedAt !== null) return false;
            if (where.expiresAt && typeof where.expiresAt === 'object' && 'gt' in where.expiresAt) {
              const gt = (where.expiresAt as { gt: Date }).gt;
              if (!(t.expiresAt > gt)) return false;
            }
            return true;
          }) ?? null
        );
      }),
      findMany: vi.fn(async ({ where }: { where: Record<string, unknown> }) => {
        return db.tokens.filter((t) => {
          if (where.email !== undefined && t.email !== where.email) return false;
          if (where.usedAt === null && t.usedAt !== null) return false;
          if (where.invalidatedAt === null && t.invalidatedAt !== null) return false;
          return true;
        });
      }),
      updateMany: vi.fn(async ({ where, data }: { where: Record<string, unknown>; data: Partial<TokenRow> }) => {
        let count = 0;
        for (const t of db.tokens) {
          if (where.email !== undefined && t.email !== where.email) continue;
          if (where.usedAt === null && t.usedAt !== null) continue;
          if (where.invalidatedAt === null && t.invalidatedAt !== null) continue;
          Object.assign(t, data);
          count++;
        }
        return { count };
      }),
      update: vi.fn(async ({ where, data }: { where: { id: string }; data: Partial<TokenRow> }) => {
        const t = db.tokens.find((x) => x.id === where.id);
        if (!t) throw new Error('Token not found');
        Object.assign(t, data);
        return t;
      }),
      count: vi.fn(async ({ where }: { where: Record<string, unknown> }) => {
        return db.tokens.filter((t) => {
          if (where.email !== undefined && t.email !== where.email) return false;
          if (where.createdAt && typeof where.createdAt === 'object' && 'gt' in where.createdAt) {
            const gt = (where.createdAt as { gt: Date }).gt;
            if (!(t.createdAt > gt)) return false;
          }
          return true;
        }).length;
      }),
    },
    user: {
      findUnique: vi.fn(async ({ where }: { where: { email?: string; id?: string } }) => {
        return (
          db.users.find((u) => {
            if (where.email !== undefined && u.email !== where.email) return false;
            if (where.id !== undefined && u.id !== where.id) return false;
            return true;
          }) ?? null
        );
      }),
      update: vi.fn(async ({ where, data }: { where: { email?: string; id?: string }; data: Partial<UserRow> }) => {
        const u = db.users.find((x) => {
          if (where.email !== undefined && x.email !== where.email) return false;
          if (where.id !== undefined && x.id !== where.id) return false;
          return true;
        });
        if (!u) throw new Error('User not found');
        Object.assign(u, data);
        return u;
      }),
      upsert: vi.fn(async ({ where, create, update }: { where: { email: string }; create: Partial<UserRow>; update: Partial<UserRow> }) => {
        let u = db.users.find((x) => x.email === where.email);
        if (u) {
          Object.assign(u, update);
          return u;
        }
        u = {
          id: nextId(),
          email: create.email!,
          emailVerified: create.emailVerified ?? false,
          emailVerifiedAt: create.emailVerifiedAt ?? null,
        };
        db.users.push(u);
        return u;
      }),
    },
  };
  return { prisma, default: prisma };
});

// ---------------------------------------------------------------------------
// Mock email sending
// ---------------------------------------------------------------------------
const sendEmailMock = vi.fn(async () => ({ ok: true }));
vi.mock('@/lib/email', () => ({
  sendVerificationEmail: sendEmailMock,
}));

// ---------------------------------------------------------------------------
// Import routes after mocks
// ---------------------------------------------------------------------------
import { POST as verifyPost } from '../route';
import { POST as resendPost } from '../resend/route';
import { GET as statusGet } from '../status/route';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
function jsonRequest(url: string, body: unknown): NextRequest {
  return new NextRequest(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

function getRequest(url: string): NextRequest {
  return new NextRequest(url, { method: 'GET' });
}

async function readJson(res: Response) {
  return res.json();
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------
describe('Email verification routes (DB-backed signed tokens)', () => {
  beforeEach(() => {
    db.reset();
    idCounter = 0;
    sendEmailMock.mockClear();
    vi.clearAllMocks();
  });

  describe('POST /api/verify-email (verification)', () => {
    it('verifies a valid token and marks the user verified', async () => {
      db.users.push({
        id: 'u1',
        email: 'alice@example.com',
        emailVerified: false,
        emailVerifiedAt: null,
      });

      // Seed a token via resend so we get a real token value
      const resendRes = await resendPost(
        jsonRequest('http://localhost/api/verify-email/resend', { email: 'alice@example.com' }),
      );
      expect(resendRes.status).toBe(200);
      expect(sendEmailMock).toHaveBeenCalledTimes(1);

      // Extract token from the email mock call
      const callArgs = sendEmailMock.mock.calls[0] as unknown as [string, string];
      const tokenMatch = String(callArgs[1]).match(/token=([A-Za-z0-9._-]+)/);
      expect(tokenMatch).not.toBeNull();
      const token = tokenMatch![1];

      const verifyRes = await verifyPost(
        jsonRequest('http://localhost/api/verify-email', { token }),
      );
      expect(verifyRes.status).toBe(200);
      const body = await readJson(verifyRes);
      expect(body.verified).toBe(true);

      const user = db.users.find((u) => u.email === 'alice@example.com')!;
      expect(user.emailVerified).toBe(true);
      expect(user.emailVerifiedAt).toBeInstanceOf(Date);

      // Token should be marked used
      const usedToken = db.tokens.find((t) => t.email === 'alice@example.com')!;
      expect(usedToken.usedAt).toBeInstanceOf(Date);
    });

    it('rejects an invalid token', async () => {
      const res = await verifyPost(
        jsonRequest('http://localhost/api/verify-email', { token: 'not-a-real-token' }),
      );
      expect(res.status).toBe(400);
      const body = await readJson(res);
      expect(body.verified).toBe(false);
    });

    it('rejects an expired token', async () => {
      db.users.push({
        id: 'u2',
        email: 'bob@example.com',
        emailVerified: false,
        emailVerifiedAt: null,
      });

      const resendRes = await resendPost(
        jsonRequest('http://localhost/api/verify-email/resend', { email: 'bob@example.com' }),
      );
      expect(resendRes.status).toBe(200);

      const callArgs = sendEmailMock.mock.calls[0] as unknown as [string, string];
      const token = String(callArgs[1]).match(/token=([A-Za-z0-9._-]+)/)![1];

      // Force expiry in the past
      const row = db.tokens.find((t) => t.email === 'bob@example.com')!;
      row.expiresAt = new Date(Date.now() - 1000);

      const res = await verifyPost(
        jsonRequest('http://localhost/api/verify-email', { token }),
      );
      expect(res.status).toBe(400);
      const body = await readJson(res);
      expect(body.verified).toBe(false);

      const user = db.users.find((u) => u.email === 'bob@example.com')!;
      expect(user.emailVerified).toBe(false);
    });

    it('rejects a token that has already been used', async () => {
      db.users.push({
        id: 'u3',
        email: 'carol@example.com',
        emailVerified: false,
        emailVerifiedAt: null,
      });

      await resendPost(
        jsonRequest('http://localhost/api/verify-email/resend', { email: 'carol@example.com' }),
      );
      const callArgs = sendEmailMock.mock.calls[0] as unknown as [string, string];
      const token = String(callArgs[1]).match(/token=([A-Za-z0-9._-]+)/)![1];

      const first = await verifyPost(
        jsonRequest('http://localhost/api/verify-email', { token }),
      );
      expect(first.status).toBe(200);

      const second = await verifyPost(
        jsonRequest('http://localhost/api/verify-email', { token }),
      );
      expect(second.status).toBe(400);
    });

    it('rejects a missing token with 400', async () => {
      const res = await verifyPost(
        jsonRequest('http://localhost/api/verify-email', {}),
      );
      expect(res.status).toBe(400);
    });
  });

  describe('POST /api/verify-email/resend', () => {
    it('creates a hashed token with a 24-hour expiration and sends an email', async () => {
      db.users.push({
        id: 'u4',
        email: 'dave@example.com',
        emailVerified: false,
        emailVerifiedAt: null,
      });

      const before = Date.now();
      const res = await resendPost(
        jsonRequest('http://localhost/api/verify-email/resend', { email: 'dave@example.com' }),
      );
      expect(res.status).toBe(200);
      expect(sendEmailMock).toHaveBeenCalledTimes(1);

      const tokenRow = db.tokens.find((t) => t.email === 'dave@example.com')!;
      expect(tokenRow).toBeDefined();
      // Stored token must be hashed, not the raw token
      const callArgs = sendEmailMock.mock.calls[0] as unknown as [string, string];
      const rawToken = String(callArgs[1]).match(/token=([A-Za-z0-9._-]+)/)![1];
      expect(tokenRow.tokenHash).not.toBe(rawToken);
      expect(tokenRow.tokenHash.length).toBeGreaterThan(20);

      // Expiration ~24h from now
      const delta = tokenRow.expiresAt.getTime() - before;
      expect(delta).toBeGreaterThan(23 * 60 * 60 * 1000);
      expect(delta).toBeLessThan(25 * 60 * 60 * 1000);
    });

    it('invalidates prior tokens when resending', async () => {
      db.users.push({
        id: 'u5',
        email: 'erin@example.com',
        emailVerified: false,
        emailVerifiedAt: null,
      });

      await resendPost(
        jsonRequest('http://localhost/api/verify-email/resend', { email: 'erin@example.com' }),
      );
      const firstCall = sendEmailMock.mock.calls[0] as unknown as [string, string];
      const firstToken = String(firstCall[1]).match(/token=([A-Za-z0-9._-]+)/)![1];

      // Clear rate-limit window by backdating the first token
      const firstRow = db.tokens.find((t) => t.email === 'erin@example.com')!;
      firstRow.createdAt = new Date(Date.now() - 60 * 60 * 1000);

      await resendPost(
        jsonRequest('http://localhost/api/verify-email/resend', { email: 'erin@example.com' }),
      );
      expect(sendEmailMock).toHaveBeenCalledTimes(2);

      const secondCall = sendEmailMock.mock.calls[1] as unknown as [string, string];
      const secondToken = String(secondCall[1]).match(/token=([A-Za-z0-9._-]+)/)![1];
      expect(secondToken).not.toBe(firstToken);

      // The first token must no longer verify
      const firstVerify = await verifyPost(
        jsonRequest('http://localhost/api/verify-email', { token: firstToken }),
      );
      expect(firstVerify.status).toBe(400);

      // The second token must verify
      const secondVerify = await verifyPost(
        jsonRequest('http://localhost/api/verify-email', { token: secondToken }),
      );
      expect(secondVerify.status).toBe(200);
    });

    it('enforces rate limiting on repeated resend requests', async () => {
      db.users.push({
        id: 'u6',
        email: 'frank@example.com',
        emailVerified: false,
        emailVerifiedAt: null,
      });

      const first = await resendPost(
        jsonRequest('http://localhost/api/verify-email/resend', { email: 'frank@example.com' }),
      );
      expect(first.status).toBe(200);

      const second = await resendPost(
        jsonRequest('http://localhost/api/verify-email/resend', { email: 'frank@example.com' }),
      );
      expect(second.status).toBe(429);
      expect(sendEmailMock).toHaveBeenCalledTimes(1);
    });

    it('rejects an invalid email with 400', async () => {
      const res = await resendPost(
        jsonRequest('http://localhost/api/verify-email/resend', { email: 'not-an-email' }),
      );
      expect(res.status).toBe(400);
      expect(sendEmailMock).not.toHaveBeenCalled();
    });

    it('does not send a new email for an already verified user', async () => {
      db.users.push({
        id: 'u7',
        email: 'grace@example.com',
        emailVerified: true,
        emailVerifiedAt: new Date(),
      });

      const res = await resendPost(
        jsonRequest('http://localhost/api/verify-email/resend', { email: 'grace@example.com' }),
      );
      expect(res.status).toBe(200);
      expect(sendEmailMock).not.toHaveBeenCalled();
    });
  });

  describe('GET /api/verify-email/status', () => {
    it('returns unverified status for a user who has not verified', async () => {
      db.users.push({
        id: 'u8',
        email: 'heidi@example.com',
        emailVerified: false,
        emailVerifiedAt: null,
      });

      const res = await statusGet(
        getRequest('http://localhost/api/verify-email/status?email=heidi@example.com'),
      );
      expect(res.status).toBe(200);
      const body = await readJson(res);
      expect(body.verified).toBe(false);
    });

    it('returns verified status after successful verification', async () => {
      db.users.push({
        id: 'u9',
        email: 'ivan@example.com',
        emailVerified: false,
        emailVerifiedAt: null,
      });

      await resendPost(
        jsonRequest('http://localhost/api/verify-email/resend', { email: 'ivan@example.com' }),
      );
      const callArgs = sendEmailMock.mock.calls[0] as unknown as [string, string];
      const token = String(callArgs[1]).match(/token=([A-Za-z0-9._-]+)/)![1];

      const verifyRes = await verifyPost(
        jsonRequest('http://localhost/api/verify-email', { token }),
      );
      expect(verifyRes.status).toBe(200);

      const res = await statusGet(
        getRequest('http://localhost/api/verify-email/status?email=ivan@example.com'),
      );
      expect(res.status).toBe(200);
      const body = await readJson(res);
      expect(body.verified).toBe(true);
    });

    it('returns 400 when email query param is missing or invalid', async () => {
      const res = await statusGet(
        getRequest('http://localhost/api/verify-email/status'),
      );
      expect(res.status).toBe(400);
    });

    it('returns unverified for an unknown email without leaking existence', async () => {
      const res = await statusGet(
        getRequest('http://localhost/api/verify-email/status?email=nobody@example.com'),
      );
      expect(res.status).toBe(200);
      const body = await readJson(res);
      expect(body.verified).toBe(false);
    });
  });

  describe('no global.mockVerifiedStatus usage', () => {
    it('does not reference global.mockVerifiedStatus in route source files', async () => {
      const fs = await import('node:fs');
      const path = await import('node:path');
      const files = [
        'app/api/verify-email/route.ts',
        'app/api/verify-email/resend/route.ts',
        'app/api/verify-email/status/route.ts',
      ];
      const root = process.cwd();
      for (const rel of files) {
        const full = path.join(root, rel);
        const content = fs.readFileSync(full, 'utf8');
        expect(content).not.toContain('mockVerifiedStatus');
      }
    });

    it('does not rely on a global mockVerifiedStatus object at runtime', () => {
      const g = globalThis as unknown as Record<string, unknown>;
      expect(g.mockVerifiedStatus).toBeUndefined();
    });
  });
});