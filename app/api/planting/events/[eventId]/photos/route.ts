import { type NextRequest, NextResponse } from 'next/server';
import { getPool } from '@/lib/db/client';
import { eventIdSchema, type EventPhoto } from '@/lib/volunteers/schema';
import { VolunteerError, listEventPhotos, uploadEventPhoto } from '@/lib/volunteers/service';
import {
  EVENT_PHOTO_TYPES,
  MAX_EVENT_PHOTO_BYTES,
  resolveEventPhotoUrl,
  storeEventPhoto,
} from '@/lib/volunteers/photos';
import { volunteerWallet, volunteerResponse } from '@/lib/volunteers/auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ eventId: string }> };

/** Post-event photo gallery. Logistics are public, so reading needs no wallet. */
export async function GET(request: NextRequest, context: Context) {
  try {
    const id = eventIdSchema.parse((await context.params).eventId);
    const photos = await listEventPhotos(getPool(), id);
    const withUrls = await Promise.all(
      photos.map(async (photo): Promise<EventPhoto> => ({
        ...photo,
        url: photo.url ?? (await resolveEventPhotoUrl(photo.storage_ref)),
      }))
    );
    return NextResponse.json({ photos: withUrls });
  } catch (error) {
    return volunteerResponse(error);
  }
}

/** Organiser uploads a photo after the event has ended. */
export async function POST(request: NextRequest, context: Context) {
  try {
    const wallet = await volunteerWallet(request);
    const id = eventIdSchema.parse((await context.params).eventId);
    const formData = await request.formData();
    const photo = formData.get('photo');
    if (!(photo instanceof File) || photo.size === 0)
      throw new VolunteerError('Choose a photo to upload', 400);
    if (!(EVENT_PHOTO_TYPES as readonly string[]).includes(photo.type))
      throw new VolunteerError('Upload a JPEG, PNG, or WebP image', 415);
    if (photo.size > MAX_EVENT_PHOTO_BYTES)
      throw new VolunteerError('Photos must be 8 MB or smaller', 413);
    const captionRaw = formData.get('caption');
    const caption =
      typeof captionRaw === 'string' && captionRaw.trim()
        ? captionRaw.trim().slice(0, 300)
        : undefined;
    const buffer = Buffer.from(await photo.arrayBuffer());
    const saved = await uploadEventPhoto(getPool(), id, wallet, { caption }, (event) =>
      storeEventPhoto(event, buffer, photo.type)
    );
    return NextResponse.json(
      { photo: { ...saved, url: await resolveEventPhotoUrl(saved.storage_ref) } },
      { status: 201 }
    );
  } catch (error) {
    return volunteerResponse(error);
  }
}
