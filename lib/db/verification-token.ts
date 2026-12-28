import crypto from 'crypto';
import { getPool } from '@/lib/db';

export const VERIFICATION_TOKEN_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
export const RESEND_RATE_LIMIT_WINDOW_MS = 60 * 1000; // 1 minute
export const RESEND_RATE_LIMIT_MAX = 3; // max resends per window

export type VerifyTokenResult = 'valid' | 'expired' | 'invalid';

export interface VerificationTokenRecord {
  id: string;
  userId: string;
  email: string;
  tokenHash: string;
  expiresAt: Date;
  consumedAt: Date | null;
  createdAt: Date;
}

export interface CreateVerificationTokenInput {
  userId: string;
  email: string;
  ttlMs?: number;
}

export interface CreateVerificationTokenResult {
  token: string;
  expiresAt: Date;
  record: VerificationTokenRecord;
}

export interface ResendRateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterMs: number;
}

function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function generateToken(): string {
  return crypto.randomBytes(32).toString('hex');
}

function mapRow(row: Record<string, unknown>): VerificationTokenRecord {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    email: String(row.email),
    tokenHash: String(row.token_hash),
    expiresAt: new Date(row.expires_at as string | Date),
    consumedAt: row.consumed_at ? new Date(row.consumed_at as string | Date) : null,
    createdAt: new Date(row.created_at as string | Date),
  };
}

/**
 * Ensures the verification_tokens table exists. Safe to call repeatedly.
 */
export async function ensureVerificationTokenTable(): Promise<void> {
  const pool = getPool();
  await pool.query(`
    CREATE TABLE IF NOT EXISTS verification_tokens (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id TEXT NOT NULL,
      email TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      expires_at TIMESTAMPTZ NOT NULL,
      consumed_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await pool.query(
    `CREATE INDEX IF NOT EXISTS idx_verification_tokens_user_email ON verification_tokens (user_id, email)`
  );
  await pool.query(
    `CREATE INDEX IF NOT EXISTS idx_verification_tokens_token_hash ON verification_tokens (token_hash)`
  );
}

/**
 * Invalidates all prior unconsumed tokens for a user/email pair.
 */
export async function invalidatePriorTokens(userId: string, email: string): Promise<number> {
  const pool = getPool();
  const result = await pool.query(
    `UPDATE verification_tokens
     SET consumed_at = NOW()
     WHERE user_id = $1 AND email = $2 AND consumed_at IS NULL`,
    [userId, email]
  );
  return result.rowCount ?? 0;
}

/**
 * Creates a new verification token, storing only its SHA-256 hash.
 * Prior tokens for the same user/email are invalidated first.
 */
export async function createVerificationToken(
  input: CreateVerificationTokenInput
): Promise<CreateVerificationTokenResult> {
  const { userId, email, ttlMs = VERIFICATION_TOKEN_TTL_MS } = input;
  const pool = getPool();

  await invalidatePriorTokens(userId, email);

  const token = generateToken();
  const tokenHash = hashToken(token);
  const expiresAt = new Date(Date.now() + ttlMs);

  const result = await pool.query(
    `INSERT INTO verification_tokens (user_id, email, token_hash, expires_at)
     VALUES ($1, $2, $3, $4)
     RETURNING id, user_id, email, token_hash, expires_at, consumed_at, created_at`,
    [userId, email, tokenHash, expiresAt]
  );

  const record = mapRow(result.rows[0] as Record<string, unknown>);
  return { token, expiresAt: record.expiresAt, record };
}

/**
 * Verifies a token and consumes it atomically.
 * Returns 'valid' if the token existed, was unconsumed, and unexpired.
 * Returns 'expired' if the token existed but is past its expiry.
 * Returns 'invalid' if the token does not exist or was already consumed.
 */
export async function verifyAndConsumeToken(token: string): Promise<VerifyTokenResult> {
  if (!token || typeof token !== 'string') {
    return 'invalid';
  }

  const pool = getPool();
  const tokenHash = hashToken(token);

  const result = await pool.query(
    `UPDATE verification_tokens
     SET consumed_at = NOW()
     WHERE token_hash = $1
       AND consumed_at IS NULL
       AND expires_at > NOW()
     RETURNING id`,
    [tokenHash]
  );

  if ((result.rowCount ?? 0) > 0) {
    return 'valid';
  }

  // Determine whether the token existed but was expired.
  const existing = await pool.query(
    `SELECT id, expires_at, consumed_at
     FROM verification_tokens
     WHERE token_hash = $1
     LIMIT 1`,
    [tokenHash]
  );

  if (existing.rows.length === 0) {
    return 'invalid';
  }

  const row = existing.rows[0] as Record<string, unknown>;
  if (row.consumed_at) {
    return 'invalid';
  }

  const expiresAt = new Date(row.expires_at as string | Date);
  if (expiresAt.getTime() <= Date.now()) {
    return 'expired';
  }

  return 'invalid';
}

/**
 * Checks whether a user/email may request another verification email.
 * Enforces a sliding window rate limit based on token creation timestamps.
 */
export async function checkResendRateLimit(
  userId: string,
  email: string,
  options?: { windowMs?: number; max?: number }
): Promise<ResendRateLimitResult> {
  const windowMs = options?.windowMs ?? RESEND_RATE_LIMIT_WINDOW_MS;
  const max = options?.max ?? RESEND_RATE_LIMIT_MAX;
  const pool = getPool();

  const windowStart = new Date(Date.now() - windowMs);
  const result = await pool.query(
    `SELECT created_at
     FROM verification_tokens
     WHERE user_id = $1 AND email = $2 AND created_at > $3
     ORDER BY created_at DESC`,
    [userId, email, windowStart]
  );

  const count = result.rows.length;
  if (count < max) {
    return { allowed: true, remaining: max - count, retryAfterMs: 0 };
  }

  const oldestInWindow = result.rows[result.rows.length - 1] as Record<string, unknown>;
  const oldestCreatedAt = new Date(oldestInWindow.created_at as string | Date);
  const retryAfterMs = Math.max(0, oldestCreatedAt.getTime() + windowMs - Date.now());

  return { allowed: false, remaining: 0, retryAfterMs };
}

/**
 * Returns the most recent unconsumed, unexpired token metadata for a user/email, if any.
 */
export async function getActiveVerificationToken(
  userId: string,
  email: string
): Promise<VerificationTokenRecord | null> {
  const pool = getPool();
  const result = await pool.query(
    `SELECT id, user_id, email, token_hash, expires_at, consumed_at, created_at
     FROM verification_tokens
     WHERE user_id = $1
       AND email = $2
       AND consumed_at IS NULL
       AND expires_at > NOW()
     ORDER BY created_at DESC
     LIMIT 1`,
    [userId, email]
  );

  if (result.rows.length === 0) {
    return null;
  }
  return mapRow(result.rows[0] as Record<string, unknown>);
}

/**
 * Checks whether a user/email has a consumed (verified) token.
 */
export async function isEmailVerified(userId: string, email: string): Promise<boolean> {
  const pool = getPool();
  const result = await pool.query(
    `SELECT 1
     FROM verification_tokens
     WHERE user_id = $1
       AND email = $2
       AND consumed_at IS NOT NULL
       AND expires_at > consumed_at
     LIMIT 1`,
    [userId, email]
  );
  return result.rows.length > 0;
}