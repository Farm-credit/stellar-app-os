/**
 * Blob storage for post-event planting photos.
 *
 * Uploads prefer private S3 (the platform's primary photo store) and fall
 * back to IPFS when only Pinata is configured. Reading resolves the stored
 * reference back to a URL: CDN when configured, a fresh signed S3 URL
 * otherwise, or the IPFS gateway for CID references.
 */
import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { uploadToIpfs } from '@/lib/ipfs/upload';
import { getCdnPhotoUrl } from '@/lib/cdn/cdn-url';
import { type PlantingEvent } from './schema';
import { VolunteerError } from './service';

export const EVENT_PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export const MAX_EVENT_PHOTO_BYTES = 8 * 1024 * 1024;

const s3Client = new S3Client({
  region: process.env.AWS_REGION || 'us-east-1',
  credentials:
    process.env.AWS_ACCESS_KEY_ID && process.env.AWS_SECRET_ACCESS_KEY
      ? {
          accessKeyId: process.env.AWS_ACCESS_KEY_ID || '',
          secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY || '',
        }
      : undefined,
});

function extensionFor(mimeType: string): string {
  return mimeType.split('/')[1] || 'jpeg';
}

/**
 * Store one event photo. Tries S3 first, then IPFS; throws a 503 when no
 * storage provider is configured so the caller can report a clear error.
 * The returned `url` is set when it can be determined at upload time
 * (CDN or IPFS); S3-only setups resolve a signed URL at read time.
 */
export async function storeEventPhoto(
  event: PlantingEvent,
  buffer: Buffer,
  mimeType: string
): Promise<{ storageRef: string; url?: string }> {
  if (process.env.AWS_S3_BUCKET) {
    try {
      const key = `event-photos/${event.id}/${Date.now()}.${extensionFor(mimeType)}`;
      await s3Client.send(
        new PutObjectCommand({
          Bucket: process.env.AWS_S3_BUCKET,
          Key: key,
          Body: buffer,
          ContentType: mimeType,
          ContentLength: buffer.byteLength,
        })
      );
      const url = process.env.NEXT_PUBLIC_CDN_URL ? getCdnPhotoUrl(key) : undefined;
      return { storageRef: key, url };
    } catch (error) {
      console.warn('[volunteers] S3 upload failed, trying IPFS', error);
    }
  }
  try {
    const result = await uploadToIpfs(
      buffer,
      `event-${event.id}-${Date.now()}.${extensionFor(mimeType)}`,
      mimeType
    );
    return { storageRef: `ipfs:${result.cid}`, url: result.gatewayUrl };
  } catch (error) {
    console.warn('[volunteers] IPFS upload failed', error);
  }
  throw new VolunteerError('Photo storage is not configured', 503);
}

/** Resolve a stored reference (S3 key or `ipfs:<cid>`) to a browsable URL. */
export async function resolveEventPhotoUrl(storageRef: string): Promise<string | null> {
  if (storageRef.startsWith('ipfs:')) {
    const gateway = process.env.IPFS_GATEWAY_URL ?? 'https://gateway.pinata.cloud/ipfs';
    return `${gateway.replace(/\/$/, '')}/${storageRef.slice('ipfs:'.length)}`;
  }
  if (process.env.NEXT_PUBLIC_CDN_URL) return getCdnPhotoUrl(storageRef);
  if (process.env.AWS_S3_BUCKET) {
    try {
      return await getSignedUrl(
        s3Client,
        new GetObjectCommand({ Bucket: process.env.AWS_S3_BUCKET, Key: storageRef }),
        { expiresIn: 3600 }
      );
    } catch {
      return null;
    }
  }
  return null;
}
