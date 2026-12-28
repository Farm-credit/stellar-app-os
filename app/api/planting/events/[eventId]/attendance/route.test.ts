import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { NextRequest } from 'next/server';

const { volunteerWallet, getPool } = vi.hoisted(() => ({
  volunteerWallet: vi.fn(),
  getPool: vi.fn(),
}));

vi.mock('@/lib/db/client', () => ({ getPool }));
vi.mock('@/lib/volunteers/auth', async (importOriginal) => ({
  ...(await importOriginal<typeof AuthModule>()),
  volunteerWallet,
}));

import type * as AuthModule from '@/lib/volunteers/auth';
import { buildAttendanceQrPayload } from '@/lib/volunteers/qr';
import { VolunteerError } from '@/lib/volunteers/service';
import { GET, POST } from './route';

const eventId = randomUUID();
const coordinator = 'G' + 'B'.repeat(55);
const volunteer = 'G' + 'C'.repeat(55);
const token = 'pass-token-1234567890abcd';
const payload = buildAttendanceQrPayload(eventId, token);

type Row = Record<string, unknown>;
let eventRow: Row | null;
let attendanceRow: Row | null;
const query = vi.fn((sql: string, params?: unknown[]): { rows: Row[] } => {
  if (sql.includes('FROM planting_events WHERE id')) return { rows: eventRow ? [eventRow] : [] };
  if (sql.includes('FOR UPDATE OF a')) {
    if (!attendanceRow || params?.[1] !== attendanceRow.qr_token) return { rows: [] };
    return { rows: [attendanceRow] };
  }
  if (sql.startsWith('UPDATE planting_event_attendance')) {
    return {
      rows: [{ checked_in_at: '2026-01-01T10:05:00.000Z', checked_in_by: params?.[1] }],
    };
  }
  if (sql.includes('FROM planting_event_attendance a')) {
    return { rows: attendanceRow ? [attendanceRow] : [] };
  }
  return { rows: [] };
});
const release = vi.fn();
const connect = vi.fn().mockResolvedValue({ query, release });
const context = { params: Promise.resolve({ eventId }) };

function makeEvent(overrides: Row = {}): Row {
  return {
    id: eventId,
    coordinator_wallet: coordinator,
    title: 'Riverbank planting',
    location: 'North gate',
    briefing: 'Bring gloves.',
    capacity: 40,
    requirements: 'Sturdy shoes.',
    starts_at: new Date(Date.now() - 10 * 60000),
    ends_at: new Date(Date.now() + 3600000),
    ...overrides,
  };
}

function makeAttendance(overrides: Row = {}): Row {
  return {
    id: 'attendance-1',
    event_id: eventId,
    volunteer_id: 'volunteer-1',
    wallet: volunteer,
    name: 'Pat',
    role: 'digger',
    qr_token: token,
    checked_in_at: null,
    checked_in_by: null,
    created_at: '2026-01-01T09:00:00.000Z',
    ...overrides,
  };
}

function postRequest(body: unknown): NextRequest {
  return { json: () => Promise.resolve(body) } as unknown as NextRequest;
}

beforeEach(() => {
  vi.clearAllMocks();
  eventRow = makeEvent();
  attendanceRow = makeAttendance();
  getPool.mockReturnValue({ query, connect });
  volunteerWallet.mockResolvedValue(coordinator);
});

describe('GET /api/planting/events/:eventId/attendance', () => {
  it('returns the caller attendance pass with a QR payload', async () => {
    volunteerWallet.mockResolvedValue(volunteer);
    const response = await GET({} as NextRequest, context);
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.attendance).toHaveLength(1);
    expect(body.attendance[0]).toMatchObject({
      id: 'attendance-1',
      volunteer_id: 'volunteer-1',
      qr_token: token,
      qr_payload: payload,
    });
  });

  it('requires sign-in and returns 404 for an unknown event', async () => {
    volunteerWallet.mockRejectedValueOnce(new VolunteerError('Sign in to continue', 401));
    expect((await GET({} as NextRequest, context)).status).toBe(401);
    eventRow = null;
    expect((await GET({} as NextRequest, context)).status).toBe(404);
  });
});

describe('POST /api/planting/events/:eventId/attendance', () => {
  it('lets the coordinator check a volunteer in from their QR payload', async () => {
    const response = await POST(postRequest({ code: payload }), context);
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.attendance).toMatchObject({
      id: 'attendance-1',
      name: 'Pat',
      checked_in_at: '2026-01-01T10:05:00.000Z',
      checked_in_by: coordinator,
    });
    expect(query).toHaveBeenCalledWith(
      expect.stringContaining('UPDATE planting_event_attendance'),
      ['attendance-1', coordinator]
    );
    expect(release).toHaveBeenCalled();
  });

  it('accepts a manually entered raw pass token', async () => {
    const response = await POST(postRequest({ code: token }), context);
    expect(response.status).toBe(200);
  });

  it('rejects check-ins from non-coordinators, outside the window, and from another event', async () => {
    volunteerWallet.mockResolvedValueOnce(volunteer);
    expect((await POST(postRequest({ code: payload }), context)).status).toBe(403);
    eventRow = makeEvent({
      starts_at: new Date(Date.now() + 3600000),
      ends_at: new Date(Date.now() + 7200000),
    });
    expect((await POST(postRequest({ code: payload }), context)).status).toBe(409);
    eventRow = makeEvent();
    const otherEvent = buildAttendanceQrPayload(randomUUID(), token);
    expect((await POST(postRequest({ code: otherEvent }), context)).status).toBe(400);
  });

  it('returns clear errors for invalid, unknown, and duplicate passes', async () => {
    expect((await POST(postRequest({ code: 'short' }), context)).status).toBe(400);
    expect((await POST(postRequest({ code: 'farmcredit://attendance/bad' }), context)).status).toBe(
      400
    );
    expect((await POST(postRequest({ code: 'x'.repeat(24) }), context)).status).toBe(404);
    attendanceRow = makeAttendance({ checked_in_at: '2026-01-01T10:00:00.000Z' });
    const duplicate = await POST(postRequest({ code: payload }), context);
    expect(duplicate.status).toBe(409);
    expect((await duplicate.json()).error).toBe('This volunteer has already been checked in');
  });

  it('requires authentication', async () => {
    volunteerWallet.mockRejectedValueOnce(new VolunteerError('Sign in to continue', 401));
    expect((await POST(postRequest({ code: payload }), context)).status).toBe(401);
  });
});
