import { NextResponse } from 'next/server';
import { planterRegistrationSchema } from '@/lib/schemas/planter-registration';
import { StrKey } from '@stellar/stellar-sdk';
import { getPool } from '@/lib/db/client';
import { MemoryRateLimiter } from '@/lib/rate-limit';

export const runtime = 'nodejs';

const MAX_PROFILE_IMAGE_SIZE = 5 * 1024 * 1024;
const registrationRateLimiter = new MemoryRateLimiter();

function isPngOrJpeg(buffer: Buffer): boolean {
  if (buffer.length < 3) return false;
  const pngMagic = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (buffer.length >= pngMagic.length && pngMagic.every((byte, i) => buffer[i] === byte)) {
    return true;
  }
  return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
}

async function validateIpfsImage(cid: string): Promise<string | null> {
  try {
    const response = await fetch(`https://ipfs.io/ipfs/${cid}`, { redirect: 'follow' });
    if (!response.ok) return 'Could not fetch IPFS file';
    const contentLength = response.headers.get('content-length');
    if (contentLength && Number.parseInt(contentLength, 10) > MAX_PROFILE_IMAGE_SIZE) {
      return 'File exceeds 5MB limit';
    }
    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.byteLength > MAX_PROFILE_IMAGE_SIZE) return 'File exceeds 5MB limit';
    if (!isPngOrJpeg(buffer)) return 'File must be PNG or JPG';
    return null;
  } catch {
    return 'Unable to validate IPFS file';
  }
}

function getClientIp(request: Request): string {
  return (
    request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    request.headers.get('x-real-ip') ||
    'unknown'
  );
}

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: string }).code === '23505'
  );
}

/** POST /api/planters/register — validate and persist a planter profile. */
export async function POST(request: Request) {
  const rateLimit = await registrationRateLimiter.limit(getClientIp(request), {
    windowMs: 15 * 60 * 1000,
    maxRequests: 5,
  });
  if (!rateLimit.success) {
    return NextResponse.json(
      { error: 'Too many registration attempts. Please try again later.' },
      {
        status: 429,
        headers: { 'Retry-After': String(rateLimit.retryAfter ?? 60) },
      }
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });
  }

  const parsed = planterRegistrationSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: 'Validation failed',
        issues: parsed.error.issues.map((issue) => ({
          path: issue.path,
          message: issue.message,
        })),
      },
      { status: 422 }
    );
  }

  const { walletPublicKey, displayName, bio, profilePhotoIpfsCid, countryCode, regions } =
    parsed.data;

  if (!StrKey.isValidEd25519PublicKey(walletPublicKey)) {
    return NextResponse.json({ error: 'Invalid Stellar wallet address' }, { status: 422 });
  }

  if (profilePhotoIpfsCid) {
    const imageError = await validateIpfsImage(profilePhotoIpfsCid);
    if (imageError) return NextResponse.json({ error: imageError }, { status: 422 });
  }

  try {
    const result = await getPool().query<{ id: string | number; kyc_status: string }>(
      `INSERT INTO planters
         (stellar_address, full_name, country_code, region, bio, profile_photo_ipfs_cid, kyc_status)
       VALUES ($1, $2, $3, $4, $5, $6, 'pending')
       RETURNING id, kyc_status`,
      [
        walletPublicKey,
        displayName,
        countryCode,
        regions.join(','),
        bio,
        profilePhotoIpfsCid || null,
      ]
    );

    const planter = result.rows[0];
    if (!planter) throw new Error('Planter insert returned no row');

    return NextResponse.json(
      { planterId: String(planter.id), status: planter.kyc_status },
      { status: 201 }
    );
  } catch (error) {
    if (isUniqueViolation(error)) {
      return NextResponse.json(
        { error: 'A planter is already registered with this Stellar address' },
        { status: 409 }
      );
    }
    console.error('Planter registration persistence failed:', error);
    return NextResponse.json(
      { error: 'Planter registration is temporarily unavailable' },
      { status: 503 }
    );
  }
}
