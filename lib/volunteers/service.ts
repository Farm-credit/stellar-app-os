import type { Pool, PoolClient } from 'pg';
import type { z } from 'zod';
import { sendRsvpConfirmation, type RsvpConfirmation } from './briefings';
import {
  type eventSchema,
  type signupSchema,
  type updateSchema,
  type PlantingEvent,
  type Volunteer,
  type EventPhoto,
} from './schema';

export class VolunteerError extends Error {
  constructor(
    message: string,
    public status: number
  ) {
    super(message);
  }
}

/** Injectable so tests can capture the RSVP email without a mail provider. */
export type ConfirmationSender = (confirmation: RsvpConfirmation) => Promise<unknown>;

const VOLUNTEER_COLUMNS = `id, event_id, wallet, name, email, role, minutes, briefing_sent_at, confirmation_sent_at`;

export async function listEvents(pool: Pool): Promise<PlantingEvent[]> {
  const result = await pool.query<PlantingEvent>(
    `SELECT e.id, e.coordinator_wallet, e.title, e.location, e.briefing,
            e.capacity, e.requirements, e.starts_at, e.ends_at,
            (SELECT COUNT(*)::int FROM planting_event_volunteers v WHERE v.event_id = e.id)
              AS volunteer_count
     FROM planting_events e
     ORDER BY e.starts_at DESC, e.id LIMIT 100`
  );
  return result.rows;
}

export async function createEvent(pool: Pool, wallet: string, input: z.infer<typeof eventSchema>) {
  if (Date.parse(input.startsAt) <= Date.now())
    throw new VolunteerError('Choose a future start time', 400);
  const result = await pool.query<PlantingEvent>(
    `INSERT INTO planting_events
       (coordinator_wallet, title, location, briefing, capacity, requirements, starts_at, ends_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *`,
    [
      wallet,
      input.title,
      input.location,
      input.briefing,
      input.capacity,
      input.requirements,
      input.startsAt,
      input.endsAt,
    ]
  );
  return { ...result.rows[0], volunteer_count: 0 };
}

async function findEvent(client: Pool | PoolClient, id: string, lock = false) {
  const result = await client.query<PlantingEvent>(
    `SELECT * FROM planting_events WHERE id = $1${lock ? ' FOR UPDATE' : ''}`,
    [id]
  );
  if (!result.rows[0]) throw new VolunteerError('Event not found', 404);
  return result.rows[0];
}

async function volunteerCount(client: Pool | PoolClient, eventId: string): Promise<number> {
  const result = await client.query<{ count: number }>(
    'SELECT COUNT(*)::int AS count FROM planting_event_volunteers WHERE event_id = $1',
    [eventId]
  );
  return result.rows[0].count;
}

export async function getEvent(pool: Pool, id: string, wallet: string) {
  const event = await findEvent(pool, id);
  const result = await pool.query<Volunteer>(
    `SELECT ${VOLUNTEER_COLUMNS}
     FROM planting_event_volunteers WHERE event_id = $1 AND ($2 = $3 OR wallet = $2)
     ORDER BY created_at, id`,
    [id, wallet, event.coordinator_wallet]
  );
  return {
    event: { ...event, volunteer_count: await volunteerCount(pool, id) },
    volunteers: result.rows,
  };
}

export async function signup(
  pool: Pool,
  id: string,
  wallet: string,
  input: z.infer<typeof signupSchema>,
  sendConfirmation: ConfirmationSender = sendRsvpConfirmation
) {
  const client = await pool.connect();
  let volunteer: Volunteer;
  let confirmation: RsvpConfirmation;
  try {
    await client.query('BEGIN');
    const event = await findEvent(client, id, true);
    if (new Date(event.starts_at).getTime() <= Date.now())
      throw new VolunteerError('Sign-up has closed', 409);
    // The event row lock serialises concurrent RSVPs, so this count cannot
    // race another insert past the capacity limit.
    if ((await volunteerCount(client, id)) >= event.capacity)
      throw new VolunteerError('This event has reached its volunteer capacity', 409);
    const result = await client.query<Volunteer>(
      `INSERT INTO planting_event_volunteers (event_id, wallet, name, email, role)
       VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING
       RETURNING ${VOLUNTEER_COLUMNS}`,
      [id, wallet, input.name, input.email, input.role]
    );
    if (!result.rows[0])
      throw new VolunteerError('This wallet or email is already registered', 409);
    volunteer = result.rows[0];
    confirmation = {
      ...volunteer,
      title: event.title,
      location: event.location,
      briefing: event.briefing,
      requirements: event.requirements,
      capacity: event.capacity,
      starts_at: event.starts_at,
      ends_at: event.ends_at,
    };
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
  // Automated RSVP confirmation email with the event logistics. Best-effort:
  // a mail outage must never discard an RSVP that is already committed.
  try {
    await sendConfirmation(confirmation);
    await pool.query(
      'UPDATE planting_event_volunteers SET confirmation_sent_at = now() WHERE id = $1',
      [volunteer.id]
    );
    volunteer = { ...volunteer, confirmation_sent_at: new Date().toISOString() };
  } catch (error) {
    console.error('[volunteers] RSVP confirmation email failed', error);
  }
  return volunteer;
}

export async function updateVolunteer(
  pool: Pool,
  id: string,
  wallet: string,
  input: z.infer<typeof updateSchema>
) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const event = await findEvent(client, id, true);
    const result = await client.query<
      Volunteer & { briefing_lease: string | null; briefing_retry_at: Date }
    >('SELECT * FROM planting_event_volunteers WHERE event_id = $1 AND id = $2 FOR UPDATE', [
      id,
      input.volunteerId,
    ]);
    const volunteer = result.rows[0];
    if (!volunteer) throw new VolunteerError('Volunteer not found', 404);
    if (input.action === 'role') {
      if (event.coordinator_wallet !== wallet)
        throw new VolunteerError('Only the coordinator can assign roles', 403);
      if (new Date(event.starts_at).getTime() <= Date.now())
        throw new VolunteerError('Roles are locked after the event starts', 409);
      if (
        volunteer.briefing_lease &&
        new Date(volunteer.briefing_retry_at).getTime() > Date.now()
      ) {
        throw new VolunteerError(
          'A briefing is being delivered; retry the role change shortly',
          409
        );
      }
      if (volunteer.role !== input.role)
        await client.query(
          `UPDATE planting_event_volunteers SET role = $3, briefing_sent_at = NULL,
         briefing_attempts = 0, briefing_lease = NULL, briefing_retry_at = now()
         WHERE event_id = $1 AND id = $2`,
          [id, input.volunteerId, input.role]
        );
    } else {
      if (volunteer.wallet !== wallet && event.coordinator_wallet !== wallet)
        throw new VolunteerError('You cannot log hours for this volunteer', 403);
      if (new Date(event.ends_at).getTime() > Date.now())
        throw new VolunteerError('Log hours after the event ends', 409);
      const duration =
        (new Date(event.ends_at).getTime() - new Date(event.starts_at).getTime()) / 60000;
      if (input.minutes > duration)
        throw new VolunteerError('Hours cannot exceed the event duration', 400);
      await client.query(
        `UPDATE planting_event_volunteers SET minutes = $3, hours_logged_at = now()
         WHERE event_id = $1 AND id = $2`,
        [id, input.volunteerId, input.minutes]
      );
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export interface StoredEventPhoto {
  storageRef: string;
  url?: string;
}

/**
 * Persist a post-event photo uploaded by the event organiser. `store` performs
 * the actual blob upload (S3/IPFS) and is injected so storage can be faked in
 * tests; only the event's coordinator may upload, and only after the event has
 * ended.
 */
export async function uploadEventPhoto(
  pool: Pool,
  id: string,
  wallet: string,
  input: { caption?: string },
  store: (event: PlantingEvent) => Promise<StoredEventPhoto>
): Promise<EventPhoto> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const event = await findEvent(client, id, true);
    if (event.coordinator_wallet !== wallet)
      throw new VolunteerError('Only the event organiser can upload photos', 403);
    if (new Date(event.ends_at).getTime() > Date.now())
      throw new VolunteerError('Photos can be uploaded after the event ends', 409);
    const stored = await store(event);
    const result = await client.query<EventPhoto>(
      `INSERT INTO planting_event_photos (event_id, uploader_wallet, storage_ref, caption)
       VALUES ($1, $2, $3, $4) RETURNING *`,
      [id, wallet, stored.storageRef, input.caption ?? null]
    );
    await client.query('COMMIT');
    return result.rows[0];
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

/** Latest post-event photos for an event. Logistics are public, so no wallet is required. */
export async function listEventPhotos(pool: Pool, id: string): Promise<EventPhoto[]> {
  const event = await findEvent(pool, id);
  const result = await pool.query<EventPhoto>(
    `SELECT id, event_id, uploader_wallet, storage_ref, caption, created_at
     FROM planting_event_photos WHERE event_id = $1
     ORDER BY created_at DESC, id`,
    [event.id]
  );
  return result.rows;
}
