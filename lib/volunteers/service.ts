import type { Pool, PoolClient } from 'pg';
import type { z } from 'zod';
import { sendRsvpConfirmation, type RsvpConfirmation } from './briefings';
import {
  STELLAR_WALLET_PATTERN,
  type eventSchema,
  type signupSchema,
  type updateSchema,
  type attendanceCheckInSchema,
  type treeTagSchema,
  type PlantingEvent,
  type Volunteer,
  type EventPhoto,
  type AttendanceRecord,
  type TreeTag,
} from './schema';
import {
  buildAttendanceQrPayload,
  buildTreeTagQrPayload,
  createAttendanceToken,
  createTreeAssetId,
  isAttendanceToken,
  parseAttendanceQrPayload,
} from './qr';
import {
  getTreeTaggingNetwork,
  registerTreeOnSoroban,
  type TreeRegistrar,
} from '@/lib/stellar/tree-registry';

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
const VOLUNTEER_COLUMNS_V = `v.id, v.event_id, v.wallet, v.name, v.email, v.role, v.minutes, v.briefing_sent_at, v.confirmation_sent_at`;
const ACTIVITY_LEAD_MS = 30 * 60 * 1000;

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
  const result = await pool.query<
    Volunteer & { attendance_token: string | null; checked_in_at: string | null }
  >(
    `SELECT ${VOLUNTEER_COLUMNS_V}, a.qr_token AS attendance_token, a.checked_in_at
     FROM planting_event_volunteers v
     LEFT JOIN planting_event_attendance a ON a.volunteer_id = v.id
     WHERE v.event_id = $1 AND ($2 = $3 OR v.wallet = $2)
     ORDER BY v.created_at, v.id`,
    [id, wallet, event.coordinator_wallet]
  );
  return {
    event: { ...event, volunteer_count: await volunteerCount(pool, id) },
    volunteers: result.rows.map((volunteer) => ({
      ...volunteer,
      attendance_qr: volunteer.attendance_token
        ? buildAttendanceQrPayload(id, volunteer.attendance_token)
        : null,
    })),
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
    const attendanceToken = createAttendanceToken();
    await client.query(
      `INSERT INTO planting_event_attendance (event_id, volunteer_id, wallet, qr_token)
       VALUES ($1, $2, $3, $4)`,
      [id, result.rows[0].id, result.rows[0].wallet, attendanceToken]
    );
    volunteer = {
      ...result.rows[0],
      attendance_token: attendanceToken,
      attendance_qr: buildAttendanceQrPayload(id, attendanceToken),
      checked_in_at: null,
    };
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

type AttendanceRow = Omit<AttendanceRecord, 'qr_payload'>;

const ATTENDANCE_COLUMNS = `a.id, a.event_id, a.volunteer_id, a.wallet, v.name, v.role,
  a.qr_token, a.checked_in_at, a.checked_in_by, a.created_at`;

function mapAttendance(row: AttendanceRow): AttendanceRecord {
  return { ...row, qr_payload: buildAttendanceQrPayload(row.event_id, row.qr_token) };
}

function assertActivityOpen(event: PlantingEvent, action: string) {
  const now = Date.now();
  if (now < new Date(event.starts_at).getTime() - ACTIVITY_LEAD_MS) {
    throw new VolunteerError(`${action} opens 30 minutes before the event starts`, 409);
  }
  if (now > new Date(event.ends_at).getTime()) {
    throw new VolunteerError(`${action} has closed for this event`, 409);
  }
}

function resolveAttendanceToken(code: string, eventId: string) {
  const parsed = parseAttendanceQrPayload(code);
  if (!parsed) {
    const trimmed = code.trim();
    if (!isAttendanceToken(trimmed)) {
      throw new VolunteerError('Invalid attendance QR code', 400);
    }
    return trimmed;
  }
  if (parsed.eventId !== eventId.toLowerCase()) {
    throw new VolunteerError('This attendance pass belongs to a different event', 400);
  }
  return parsed.token;
}

/** Lists attendance passes and check-in state for the coordinator or the caller. */
export async function listAttendance(
  pool: Pool,
  id: string,
  wallet: string
): Promise<AttendanceRecord[]> {
  const event = await findEvent(pool, id);
  const result = await pool.query<AttendanceRow>(
    `SELECT ${ATTENDANCE_COLUMNS}
     FROM planting_event_attendance a
     JOIN planting_event_volunteers v ON v.id = a.volunteer_id
     WHERE a.event_id = $1 AND ($2 = $3 OR a.wallet = $2)
     ORDER BY a.created_at, a.id`,
    [id, wallet, event.coordinator_wallet]
  );
  return result.rows.map(mapAttendance);
}

/** Validates a volunteer's QR pass and records their arrival once. */
export async function checkInAttendance(
  pool: Pool,
  id: string,
  wallet: string,
  input: z.infer<typeof attendanceCheckInSchema>
): Promise<AttendanceRecord> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const event = await findEvent(client, id, true);
    if (event.coordinator_wallet !== wallet) {
      throw new VolunteerError('Only the event coordinator can check in volunteers', 403);
    }
    assertActivityOpen(event, 'Check-in');
    const token = resolveAttendanceToken(input.code, id);
    const result = await client.query<AttendanceRow>(
      `SELECT ${ATTENDANCE_COLUMNS}
       FROM planting_event_attendance a
       JOIN planting_event_volunteers v ON v.id = a.volunteer_id
       WHERE a.event_id = $1 AND a.qr_token = $2
       FOR UPDATE OF a`,
      [id, token]
    );
    const attendance = result.rows[0];
    if (!attendance) {
      throw new VolunteerError('Attendance pass not found for this event', 404);
    }
    if (attendance.checked_in_at) {
      throw new VolunteerError('This volunteer has already been checked in', 409);
    }
    const updated = await client.query<{
      checked_in_at: string;
      checked_in_by: string;
    }>(
      `UPDATE planting_event_attendance
       SET checked_in_at = now(), checked_in_by = $2
       WHERE id = $1 AND checked_in_at IS NULL
       RETURNING checked_in_at, checked_in_by`,
      [attendance.id, wallet]
    );
    await client.query('COMMIT');
    return mapAttendance({
      ...attendance,
      checked_in_at: updated.rows[0].checked_in_at,
      checked_in_by: updated.rows[0].checked_in_by,
    });
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

/** Latest tree tags generated for an event. Logistics and tags are public. */
export async function listTreeTags(pool: Pool, id: string): Promise<TreeTag[]> {
  const event = await findEvent(pool, id);
  const result = await pool.query<TreeTag>(
    `SELECT id, event_id, asset_id, species, qr_payload, volunteer_id, planter_wallet,
            latitude, longitude, notes, created_by_wallet, chain_network, chain_status,
            tree_registry_id, chain_tx_hash, chain_error, created_at
     FROM planting_event_tree_tags
     WHERE event_id = $1
     ORDER BY created_at DESC, id DESC`,
    [event.id]
  );
  return result.rows;
}

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: string }).code === '23505'
  );
}

async function confirmTreeTag(
  client: Pool | PoolClient,
  tag: TreeTag,
  region: string,
  register: TreeRegistrar
): Promise<TreeTag> {
  try {
    const result = await register({
      eventId: tag.event_id,
      assetId: tag.asset_id,
      species: tag.species,
      region,
      sponsor: tag.created_by_wallet,
      planter: tag.planter_wallet,
      network: tag.chain_network,
    });
    const updated = await client.query<TreeTag>(
      `UPDATE planting_event_tree_tags
       SET chain_status = 'confirmed', tree_registry_id = $2, chain_tx_hash = $3, chain_error = NULL
       WHERE id = $1 RETURNING *`,
      [tag.id, result.treeRegistryId, result.txHash]
    );
    return (
      updated.rows[0] ?? {
        ...tag,
        chain_status: 'confirmed',
        tree_registry_id: result.treeRegistryId,
        chain_tx_hash: result.txHash,
        chain_error: null,
      }
    );
  } catch (error) {
    const message = (
      error instanceof Error ? error.message : 'Tree registry registration failed'
    ).slice(0, 500);
    const updated = await client.query<TreeTag>(
      `UPDATE planting_event_tree_tags
       SET chain_status = 'failed', chain_error = $2
       WHERE id = $1 RETURNING *`,
      [tag.id, message]
    );
    return (
      updated.rows[0] ?? {
        ...tag,
        chain_status: 'failed',
        chain_error: message,
      }
    );
  }
}

/**
 * Generates a unique tree asset ID and QR tag, persists it, then registers the
 * tree on the Soroban tree registry. Registration failures are stored on the
 * tag so the coordinator can retry without losing the planted tree record.
 */
export async function createTreeTag(
  pool: Pool,
  id: string,
  wallet: string,
  input: z.infer<typeof treeTagSchema>,
  register: TreeRegistrar = registerTreeOnSoroban
): Promise<TreeTag> {
  const client = await pool.connect();
  let tag: TreeTag | undefined;
  let region = '';
  try {
    await client.query('BEGIN');
    const event = await findEvent(client, id, true);
    region = event.location;
    if (event.coordinator_wallet !== wallet) {
      throw new VolunteerError('Only the event coordinator can create tree tags', 403);
    }
    assertActivityOpen(event, 'Tree tagging');
    let planterWallet = wallet;
    if (input.volunteerId) {
      const volunteer = await client.query<{ wallet: string }>(
        'SELECT wallet FROM planting_event_volunteers WHERE event_id = $1 AND id = $2',
        [id, input.volunteerId]
      );
      if (!volunteer.rows[0]) throw new VolunteerError('Volunteer not found', 404);
      planterWallet = volunteer.rows[0].wallet;
      if (input.planterWallet && input.planterWallet !== planterWallet) {
        throw new VolunteerError('Planter wallet does not match the selected volunteer', 400);
      }
    } else if (input.planterWallet) {
      planterWallet = input.planterWallet;
    }
    if (!STELLAR_WALLET_PATTERN.test(planterWallet)) {
      throw new VolunteerError('Enter a valid Stellar wallet address for the planter', 400);
    }
    const network = getTreeTaggingNetwork();
    let created: TreeTag | undefined;
    for (let attempt = 0; attempt < 5; attempt++) {
      const assetId = createTreeAssetId(id);
      const qrPayload = buildTreeTagQrPayload(assetId, id, network);
      try {
        const result = await client.query<TreeTag>(
          `INSERT INTO planting_event_tree_tags
             (event_id, asset_id, species, qr_payload, volunteer_id, planter_wallet,
              latitude, longitude, notes, created_by_wallet, chain_network)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
           RETURNING *`,
          [
            id,
            assetId,
            input.species,
            qrPayload,
            input.volunteerId ?? null,
            planterWallet,
            input.latitude ?? null,
            input.longitude ?? null,
            input.notes ?? null,
            wallet,
            network,
          ]
        );
        created = result.rows[0];
        break;
      } catch (error) {
        if (!isUniqueViolation(error) || attempt === 4) throw error;
      }
    }
    if (!created) {
      throw new VolunteerError('Unable to allocate a unique tree asset ID. Please try again', 503);
    }
    await client.query('COMMIT');
    tag = created;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
  if (!tag) throw new VolunteerError('Unable to create tree tag', 500);
  return confirmTreeTag(pool, tag, region, register);
}

/** Retries Soroban registration for a persisted tag that failed or is pending. */
export async function retryTreeTagRegistration(
  pool: Pool,
  id: string,
  wallet: string,
  tagId: string,
  register: TreeRegistrar = registerTreeOnSoroban
): Promise<TreeTag> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const event = await findEvent(client, id);
    if (event.coordinator_wallet !== wallet) {
      throw new VolunteerError('Only the event coordinator can register tree tags', 403);
    }
    const result = await client.query<TreeTag>(
      'SELECT * FROM planting_event_tree_tags WHERE event_id = $1 AND id = $2 FOR UPDATE',
      [id, tagId]
    );
    const current = result.rows[0];
    if (!current) throw new VolunteerError('Tree tag not found', 404);
    if (current.chain_status === 'confirmed') {
      throw new VolunteerError('Tree tag is already confirmed on-chain', 409);
    }
    const claimed = await client.query<TreeTag>(
      `UPDATE planting_event_tree_tags
       SET chain_status = 'pending', chain_error = NULL
       WHERE id = $1 AND chain_status <> 'confirmed'
       RETURNING *`,
      [current.id]
    );
    const tag = claimed.rows[0] ?? { ...current, chain_status: 'pending', chain_error: null };
    const confirmed = await confirmTreeTag(client, tag, event.location, register);
    await client.query('COMMIT');
    return confirmed;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
