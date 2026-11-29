import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { NextRequest } from 'next/server';

const { volunteerWallet, getPool, storeEventPhoto, resolveEventPhotoUrl } = vi.hoisted(() => ({
  volunteerWallet: vi.fn(),
  getPool: vi.fn(),
  storeEventPhoto: vi.fn(),
  resolveEventPhotoUrl: vi.fn(),
}));

vi.mock('@/lib/db/client', () => ({ getPool }));
vi.mock('@/lib/volunteers/photos', () => ({
  EVENT_PHOTO_TYPES: ['image/jpeg', 'image/png', 'image/webp'],
  MAX_EVENT_PHOTO_BYTES: 8 * 1024 * 1024,
  storeEventPhoto,
  resolveEventPhotoUrl,
}));
vi.mock('@/lib/volunteers/auth', async (importOriginal) => ({
  ...(await importOriginal<typeof AuthModule>()),
  volunteerWallet,
}));

import type * as AuthModule from '@/lib/volunteers/auth';
import { VolunteerError } from '@/lib/volunteers/service';
import { GET, POST } from './route';

const eventId = randomUUID();
const coordinator = 'G' + 'B'.repeat(55);
const outsider = 'G' + 'C'.repeat(55);

type Row = Record<string, unknown>;
const query = vi.fn((sql: string, params?: unknown[]): { rows: Row[] } => {
  if (sql.includes('FROM planting_events WHERE id')) return { rows: eventRow ? [eventRow] : [] };
  if (sql.includes('INSERT INTO planting_event_photos')) {
    return {
      rows: [
        {
          id: 'photo-1',
          event_id: params?.[0],
          uploader_wallet: params?.[1],
          storage_ref: params?.[2],
          caption: params?.[3] ?? null,
          created_at: '2026-01-01T00:00:00.000Z',
        },
      ],
    };
  }
  if (sql.includes('FROM planting_event_photos')) return { rows: [photoRow] };
  return { rows: [] };
});
const photoRow: Row = {
  id: 'photo-1',
  event_id: eventId,
  uploader_wallet: coordinator,
  storage_ref: 'event-photos/x/1.jpg',
  caption: 'Seedlings',
  created_at: '2026-01-01T00:00:00.000Z',
};
let eventRow: Row | null = null;

function makeEventRow(overrides: Row = {}): Row {
  return {
    id: eventId,
    coordinator_wallet: coordinator,
    title: 'Riverbank planting',
    location: 'North gate',
    briefing: 'Bring gloves.',
    capacity: 40,
    requirements: 'Sturdy shoes.',
    starts_at: new Date(Date.now() - 3 * 3600000),
    ends_at: new Date(Date.now() - 3600000),
    ...overrides,
  };
}

function makePhotoFile(type = 'image/jpeg', size?: number): File {
  const file = new File(['snapshot'], 'planting.jpg', { type }) as File & {
    arrayBuffer: () => Promise<ArrayBuffer>;
  };
  Object.defineProperty(file, 'arrayBuffer', {
    value: () => {
      const buffer = Buffer.from('snapshot');
      return Promise.resolve(
        buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength)
      );
    },
    configurable: true,
  });
  if (size !== undefined) Object.defineProperty(file, 'size', { value: size, configurable: true });
  return file;
}

function postRequest(form: Record<string, string | File>): NextRequest {
  const formData = new FormData();
  for (const [key, value] of Object.entries(form)) formData.append(key, value);
  return {
    formData: () => Promise.resolve(formData),
  } as unknown as NextRequest;
}

const connect = vi.fn();
const context = { params: Promise.resolve({ eventId }) };

beforeEach(() => {
  vi.clearAllMocks();
  eventRow = makeEventRow();
  connect.mockResolvedValue({ query, release: vi.fn() });
  getPool.mockReturnValue({ query, connect });
  storeEventPhoto.mockResolvedValue({ storageRef: 'event-photos/x/1.jpg' });
  resolveEventPhotoUrl.mockResolvedValue('https://cdn.example/event-photos/x/1.jpg');
  volunteerWallet.mockResolvedValue(coordinator);
});

describe('GET /api/planting/events/:eventId/photos', () => {
  it('lists post-event photos publicly with resolved URLs', async () => {
    const response = await GET({} as NextRequest, context);
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.photos).toHaveLength(1);
    expect(body.photos[0]).toMatchObject({
      storage_ref: 'event-photos/x/1.jpg',
      caption: 'Seedlings',
      url: 'https://cdn.example/event-photos/x/1.jpg',
    });
    expect(volunteerWallet).not.toHaveBeenCalled();
  });

  it('returns 404 for an unknown event', async () => {
    eventRow = null;
    const response = await GET({} as NextRequest, context);
    expect(response.status).toBe(404);
    expect((await response.json()).error).toBe('Event not found');
  });
});

describe('POST /api/planting/events/:eventId/photos', () => {
  it('lets the organiser upload a photo after the event ends', async () => {
    const response = await POST(
      postRequest({ photo: makePhotoFile(), caption: 'First seedlings' }),
      context
    );
    const body = await response.json();
    expect(response.status).toBe(201);
    expect(body.photo).toMatchObject({
      id: 'photo-1',
      storage_ref: 'event-photos/x/1.jpg',
      caption: 'First seedlings',
      url: 'https://cdn.example/event-photos/x/1.jpg',
    });
    expect(storeEventPhoto).toHaveBeenCalledTimes(1);
    expect(volunteerWallet).toHaveBeenCalledTimes(1);
  });

  it('requires an authenticated session', async () => {
    volunteerWallet.mockRejectedValue(new VolunteerError('Sign in to continue', 401));
    const response = await POST(postRequest({ photo: makePhotoFile() }), context);
    expect(response.status).toBe(401);
    expect(storeEventPhoto).not.toHaveBeenCalled();
  });

  it('rejects uploads from anyone other than the organiser', async () => {
    volunteerWallet.mockResolvedValue(outsider);
    const response = await POST(postRequest({ photo: makePhotoFile() }), context);
    expect(response.status).toBe(403);
    expect(storeEventPhoto).not.toHaveBeenCalled();
  });

  it('rejects uploads before the event has ended', async () => {
    eventRow = makeEventRow({
      starts_at: new Date(Date.now() + 3600000),
      ends_at: new Date(Date.now() + 7200000),
    });
    const response = await POST(postRequest({ photo: makePhotoFile() }), context);
    expect(response.status).toBe(409);
    expect(storeEventPhoto).not.toHaveBeenCalled();
  });

  it('validates the uploaded file type, presence, and size', async () => {
    const missing = await POST(postRequest({ caption: 'no photo' }), context);
    expect(missing.status).toBe(400);
    const wrongType = await POST(postRequest({ photo: makePhotoFile('image/gif') }), context);
    expect(wrongType.status).toBe(415);
    const oversized = await POST(
      postRequest({ photo: makePhotoFile('image/jpeg', 9 * 1024 * 1024) }),
      context
    );
    expect(oversized.status).toBe(413);
    expect(storeEventPhoto).not.toHaveBeenCalled();
  });
});
