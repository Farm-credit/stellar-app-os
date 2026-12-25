import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  checkInAttendance,
  createEvent,
  createTreeTag,
  getEvent,
  listAttendance,
  listEventPhotos,
  listEvents,
  listTreeTags,
  retryTreeTagRegistration,
  signup,
  updateVolunteer,
  uploadEventPhoto,
} from './service';
import { processBriefings } from './briefings';
import { eventSchema, signupSchema, updateSchema } from './schema';

// Explicit test database only: never use the application's DATABASE_URL.
const database = process.env.VOLUNTEER_TEST_DATABASE_URL;
describe.skipIf(!database)('volunteer coordination with PostgreSQL', () => {
  const schema = `volunteers_1662_${randomUUID().replaceAll('-', '')}`;
  const admin = new Pool({ connectionString: database });
  const pool = new Pool({ connectionString: database, options: `-c search_path=${schema}` });
  const coordinator = 'coordinator';
  const volunteer = 'volunteer';
  let id: string;
  const input = { name: 'Pat', email: 'pat@example.test', role: 'digger' as const };
  const confirm = vi.fn<(confirmation: unknown) => Promise<unknown>>();

  beforeAll(async () => {
    await admin.query(`CREATE SCHEMA ${schema}`);
    await pool.query(
      readFileSync(resolve('db/migrations/027_create_planting_event_volunteers.sql'), 'utf8')
    );
    await pool.query(
      readFileSync(resolve('db/migrations/034_planting_event_rsvp_photos.sql'), 'utf8')
    );
    await pool.query(
      readFileSync(resolve('db/migrations/042_planting_event_attendance_tree_tags.sql'), 'utf8')
    );
  });
  afterAll(async () => {
    await pool.end();
    await admin.query(`DROP SCHEMA ${schema} CASCADE`);
    await admin.end();
  });
  beforeEach(async () => {
    confirm.mockReset();
    confirm.mockResolvedValue(undefined);
    await pool.query('TRUNCATE planting_events CASCADE');
    id = (
      await createEvent(pool, coordinator, {
        title: 'Community planting',
        location: 'North gate',
        briefing: 'Bring water and sturdy shoes.',
        capacity: 25,
        requirements: 'Bring water, gloves, and sturdy shoes.',
        startsAt: new Date(Date.now() + 3600000).toISOString(),
        endsAt: new Date(Date.now() + 10800000).toISOString(),
      })
    ).id;
  });

  it('persists signups and prevents duplicate wallets/emails under concurrent requests', async () => {
    const results = await Promise.allSettled([
      signup(pool, id, volunteer, input, confirm),
      signup(pool, id, volunteer, input, confirm),
    ]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    await expect(signup(pool, id, 'another-wallet', input, confirm)).rejects.toMatchObject({
      status: 409,
    });
    expect((await getEvent(pool, id, coordinator)).volunteers).toHaveLength(1);
  });

  it('lists events with date, location, capacity, requirements, and RSVP count', async () => {
    await signup(pool, id, volunteer, input, confirm);
    const [listed] = await listEvents(pool);
    expect(listed).toMatchObject({
      id,
      location: 'North gate',
      capacity: 25,
      requirements: 'Bring water, gloves, and sturdy shoes.',
      volunteer_count: 1,
    });
    expect(listed.starts_at).toBeTruthy();
    expect(listed.ends_at).toBeTruthy();
  });

  it('enforces the volunteer capacity so RSVPs beyond the limit are rejected', async () => {
    await pool.query('UPDATE planting_events SET capacity = 1 WHERE id = $1', [id]);
    await signup(pool, id, volunteer, input, confirm);
    await expect(
      signup(pool, id, 'another-wallet', { ...input, email: 'other@example.test' }, confirm)
    ).rejects.toMatchObject({
      status: 409,
      message: 'This event has reached its volunteer capacity',
    });
    expect(confirm).toHaveBeenCalledTimes(1);
    expect((await getEvent(pool, id, coordinator)).volunteers).toHaveLength(1);
  });

  it('sends an automated confirmation email with the logistics on RSVP', async () => {
    const record = await signup(pool, id, volunteer, input, confirm);
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(confirm.mock.calls[0][0]).toMatchObject({
      email: input.email,
      name: input.name,
      role: 'digger',
      title: 'Community planting',
      location: 'North gate',
      briefing: 'Bring water and sturdy shoes.',
      requirements: 'Bring water, gloves, and sturdy shoes.',
      capacity: 25,
    });
    expect(record.confirmation_sent_at).not.toBeNull();
    const stored = await pool.query<{ confirmation_sent_at: Date | null }>(
      'SELECT confirmation_sent_at FROM planting_event_volunteers WHERE id = $1',
      [record.id]
    );
    expect(stored.rows[0].confirmation_sent_at).not.toBeNull();
  });

  it('keeps the committed RSVP when the confirmation email fails', async () => {
    confirm.mockRejectedValueOnce(new Error('provider unavailable'));
    const record = await signup(pool, id, volunteer, input, confirm);
    expect(record.confirmation_sent_at).toBeNull();
    expect((await getEvent(pool, id, coordinator)).volunteers).toHaveLength(1);
  });

  it('restricts roster contact details and role assignment to the correct coordinator', async () => {
    const record = await signup(pool, id, volunteer, input, confirm);
    expect((await getEvent(pool, id, 'outsider')).volunteers).toEqual([]);
    expect((await getEvent(pool, id, volunteer)).volunteers[0].email).toBe(input.email);
    await expect(
      updateVolunteer(pool, id, volunteer, {
        action: 'role',
        volunteerId: record.id,
        role: 'photographer',
      })
    ).rejects.toMatchObject({ status: 403 });
    await updateVolunteer(pool, id, coordinator, {
      action: 'role',
      volunteerId: record.id,
      role: 'team-lead',
    });
    expect((await getEvent(pool, id, volunteer)).volunteers[0].role).toBe('team-lead');
  });

  it('rejects cross-event updates and signups after the start', async () => {
    const record = await signup(pool, id, volunteer, input, confirm);
    await expect(
      updateVolunteer(pool, randomUUID(), coordinator, {
        action: 'role',
        volunteerId: record.id,
        role: 'photographer',
      })
    ).rejects.toMatchObject({ status: 404 });
    await pool.query(
      "UPDATE planting_events SET starts_at = now() - interval '1 hour' WHERE id = $1",
      [id]
    );
    await expect(
      signup(pool, id, 'late', { ...input, email: 'late@example.test' }, confirm)
    ).rejects.toMatchObject({ status: 409 });
    await expect(
      updateVolunteer(pool, id, coordinator, {
        action: 'role',
        volunteerId: record.id,
        role: 'photographer',
      })
    ).rejects.toMatchObject({ status: 409 });
  });

  it('logs and corrects hours only after the event, within its duration and for authorized users', async () => {
    const record = await signup(pool, id, volunteer, input, confirm);
    const update = { action: 'hours' as const, volunteerId: record.id, minutes: 90 };
    await expect(updateVolunteer(pool, id, volunteer, update)).rejects.toMatchObject({
      status: 409,
    });
    await pool.query(
      "UPDATE planting_events SET starts_at = now() - interval '3 hours', ends_at = now() - interval '1 hour' WHERE id = $1",
      [id]
    );
    await expect(updateVolunteer(pool, id, 'outsider', update)).rejects.toMatchObject({
      status: 403,
    });
    await expect(
      updateVolunteer(pool, id, volunteer, { ...update, minutes: 121 })
    ).rejects.toMatchObject({
      status: 400,
    });
    await updateVolunteer(pool, id, volunteer, update);
    await updateVolunteer(pool, id, coordinator, { ...update, minutes: 100 });
    expect((await getEvent(pool, id, volunteer)).volunteers[0].minutes).toBe(100);
  });

  it('lets only the organiser upload post-event photos, which are then listed', async () => {
    const store = vi.fn().mockResolvedValue({ storageRef: 'event-photos/x/1.jpg' });
    await expect(uploadEventPhoto(pool, id, coordinator, {}, store)).rejects.toMatchObject({
      status: 409,
    });
    expect(store).not.toHaveBeenCalled();
    await pool.query(
      "UPDATE planting_events SET starts_at = now() - interval '3 hours', ends_at = now() - interval '1 hour' WHERE id = $1",
      [id]
    );
    await expect(uploadEventPhoto(pool, id, volunteer, {}, store)).rejects.toMatchObject({
      status: 403,
    });
    const photo = await uploadEventPhoto(pool, id, coordinator, { caption: 'Seedlings in' }, store);
    expect(photo).toMatchObject({
      event_id: id,
      uploader_wallet: coordinator,
      storage_ref: 'event-photos/x/1.jpg',
      caption: 'Seedlings in',
    });
    const listed = await listEventPhotos(pool, id);
    expect(listed).toHaveLength(1);
    expect(listed[0].id).toBe(photo.id);
    await expect(listEventPhotos(pool, randomUUID())).rejects.toMatchObject({ status: 404 });
    // A failed storage upload rolls the record back.
    const failing = vi.fn().mockRejectedValue(new Error('storage down'));
    await expect(uploadEventPhoto(pool, id, coordinator, {}, failing)).rejects.toThrow(
      'storage down'
    );
    expect(await listEventPhotos(pool, id)).toHaveLength(1);
  });

  it('delivers one briefing across simultaneous workers and resends when the assigned role changes', async () => {
    const record = await signup(pool, id, volunteer, input, confirm);
    const send = vi.fn().mockResolvedValue(undefined);
    await Promise.all([processBriefings(pool, send), processBriefings(pool, send)]);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0]).toMatchObject({
      role: 'digger',
      location: 'North gate',
      briefing: 'Bring water and sturdy shoes.',
    });
    await processBriefings(pool, send);
    expect(send).toHaveBeenCalledTimes(1);
    await updateVolunteer(pool, id, coordinator, {
      action: 'role',
      volunteerId: record.id,
      role: 'photographer',
    });
    await processBriefings(pool, send);
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[1][0].role).toBe('photographer');
  });

  it('retains failed briefings for retry, bounds attempts, and excludes events outside the delivery window', async () => {
    await signup(pool, id, volunteer, input, confirm);
    const send = vi.fn().mockRejectedValue(new Error('provider unavailable'));
    expect(await processBriefings(pool, send)).toEqual({ sent: 0, failed: 1 });
    await processBriefings(pool, send);
    expect(send).toHaveBeenCalledTimes(1);
    await pool.query('UPDATE planting_event_volunteers SET briefing_retry_at = now()');
    send.mockResolvedValue(undefined);
    expect(await processBriefings(pool, send)).toEqual({ sent: 1, failed: 0 });
    await pool.query(
      'UPDATE planting_event_volunteers SET briefing_sent_at = NULL, briefing_attempts = 5, briefing_retry_at = now()'
    );
    await processBriefings(pool, send);
    expect(send).toHaveBeenCalledTimes(2);
    await pool.query('UPDATE planting_event_volunteers SET briefing_attempts = 0');
    await pool.query(
      "UPDATE planting_events SET starts_at = now() + interval '2 days', ends_at = now() + interval '2 days 2 hours'"
    );
    await processBriefings(pool, send);
    await pool.query(
      "UPDATE planting_events SET starts_at = now() - interval '2 hours', ends_at = now() - interval '1 hour'"
    );
    await processBriefings(pool, send);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('recovers expired leases and prevents role edits during active delivery', async () => {
    const record = await signup(pool, id, volunteer, input, confirm);
    await pool.query(
      "UPDATE planting_event_volunteers SET briefing_lease = $1, briefing_retry_at = now() + interval '15 minutes'",
      [randomUUID()]
    );
    await expect(
      updateVolunteer(pool, id, coordinator, {
        action: 'role',
        volunteerId: record.id,
        role: 'photographer',
      })
    ).rejects.toMatchObject({ status: 409 });
    const send = vi.fn().mockResolvedValue(undefined);
    await processBriefings(pool, send);
    expect(send).not.toHaveBeenCalled();
    await pool.query(
      "UPDATE planting_event_volunteers SET briefing_retry_at = now() - interval '1 minute'"
    );
    expect(await processBriefings(pool, send)).toEqual({ sent: 1, failed: 0 });
  });
  it('issues an attendance pass with signup and allows one coordinator QR check-in', async () => {
    const record = await signup(pool, id, volunteer, input, confirm);
    expect(record.attendance_token).toMatch(/^[A-Za-z0-9_-]{16,128}$/);
    expect(record.attendance_qr).toContain(record.attendance_token);
    await pool.query(
      "UPDATE planting_events SET starts_at = now() - interval '10 minutes', ends_at = now() + interval '2 hours' WHERE id = $1",
      [id]
    );
    const ownPasses = await listAttendance(pool, id, volunteer);
    expect(ownPasses).toHaveLength(1);
    expect(ownPasses[0]).toMatchObject({
      volunteer_id: record.id,
      wallet: volunteer,
      checked_in_at: null,
    });
    await expect(
      checkInAttendance(pool, id, volunteer, { code: ownPasses[0].qr_payload })
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      checkInAttendance(pool, id, coordinator, {
        code: `farmcredit://attendance/${randomUUID()}/${ownPasses[0].qr_token}`,
      })
    ).rejects.toMatchObject({ status: 400 });
    const checkedIn = await checkInAttendance(pool, id, coordinator, {
      code: ownPasses[0].qr_payload,
    });
    expect(checkedIn.checked_in_at).not.toBeNull();
    expect(checkedIn.checked_in_by).toBe(coordinator);
    await expect(
      checkInAttendance(pool, id, coordinator, { code: ownPasses[0].qr_token })
    ).rejects.toMatchObject({ status: 409 });
    expect((await getEvent(pool, id, coordinator)).volunteers[0].checked_in_at).not.toBeNull();
    expect(await listAttendance(pool, id, coordinator)).toHaveLength(1);
  });

  it('creates unique tree tags and retries failed Soroban registrations', async () => {
    const owner = 'G' + 'A'.repeat(55);
    const planter = 'G' + 'B'.repeat(55);
    const treeEvent = await createEvent(pool, owner, {
      title: 'Community planting',
      location: 'North gate',
      briefing: 'Bring water and sturdy shoes.',
      capacity: 25,
      requirements: 'Bring water, gloves, and sturdy shoes.',
      startsAt: new Date(Date.now() + 3600000).toISOString(),
      endsAt: new Date(Date.now() + 10800000).toISOString(),
    });
    const signingUp = await signup(
      pool,
      treeEvent.id,
      planter,
      { ...input, email: 'planter@example.test' },
      confirm
    );
    await pool.query(
      "UPDATE planting_events SET starts_at = now() - interval '10 minutes', ends_at = now() + interval '2 hours' WHERE id = $1",
      [treeEvent.id]
    );
    const register = vi.fn().mockResolvedValue({
      treeRegistryId: 42,
      txHash: 'tx-hash',
      network: 'testnet',
    });
    await expect(
      createTreeTag(pool, treeEvent.id, planter, { species: 'Oak' }, register)
    ).rejects.toMatchObject({ status: 403 });
    const tag = await createTreeTag(
      pool,
      treeEvent.id,
      owner,
      { species: 'Oak', volunteerId: signingUp.id, notes: 'Near the path' },
      register
    );
    expect(tag).toMatchObject({
      event_id: treeEvent.id,
      species: 'Oak',
      volunteer_id: signingUp.id,
      planter_wallet: planter,
      created_by_wallet: owner,
      chain_network: 'testnet',
      chain_status: 'confirmed',
      tree_registry_id: 42,
      chain_tx_hash: 'tx-hash',
      chain_error: null,
    });
    expect(tag.asset_id).toMatch(/^FC-/);
    expect(tag.qr_payload).toBe(
      `farmcredit://tree-tag/${tag.asset_id}?event=${treeEvent.id}&network=testnet`
    );
    expect(register).toHaveBeenCalledWith({
      eventId: treeEvent.id,
      assetId: tag.asset_id,
      species: 'Oak',
      region: 'North gate',
      sponsor: owner,
      planter,
      network: 'testnet',
    });
    await expect(
      createTreeTag(pool, treeEvent.id, owner, { species: 'Oak', planterWallet: 'bad' }, register)
    ).rejects.toMatchObject({ status: 400 });

    const failing = vi.fn().mockRejectedValue(new Error('RPC down'));
    const failed = await createTreeTag(
      pool,
      treeEvent.id,
      owner,
      { species: 'Maple', planterWallet: owner },
      failing
    );
    expect(failed).toMatchObject({ chain_status: 'failed', chain_error: 'RPC down' });
    const retried = await retryTreeTagRegistration(pool, treeEvent.id, owner, failed.id, register);
    expect(retried).toMatchObject({ chain_status: 'confirmed', chain_tx_hash: 'tx-hash' });
    await expect(
      retryTreeTagRegistration(pool, treeEvent.id, owner, failed.id, register)
    ).rejects.toMatchObject({ status: 409 });
    expect(await listTreeTags(pool, treeEvent.id)).toHaveLength(2);
  });

  it('serialises concurrent tree tag retries so only one registration runs', async () => {
    const owner = 'G' + 'A'.repeat(55);
    const treeEvent = await createEvent(pool, owner, {
      title: 'Concurrent planting',
      location: 'South gate',
      briefing: 'Bring water.',
      capacity: 10,
      requirements: 'Bring gloves.',
      startsAt: new Date(Date.now() + 3600000).toISOString(),
      endsAt: new Date(Date.now() + 7200000).toISOString(),
    });
    await pool.query(
      "UPDATE planting_events SET starts_at = now() - interval '10 minutes', ends_at = now() + interval '2 hours' WHERE id = $1",
      [treeEvent.id]
    );
    const failed = await createTreeTag(
      pool,
      treeEvent.id,
      owner,
      { species: 'Oak', planterWallet: owner },
      vi.fn().mockRejectedValue(new Error('RPC down'))
    );

    let releaseRegistration!: () => void;
    const registrationGate = new Promise<void>((resolve) => {
      releaseRegistration = resolve;
    });
    let markStarted!: () => void;
    const registrationStarted = new Promise<void>((resolve) => {
      markStarted = resolve;
    });
    const slowRegister = vi.fn(async () => {
      markStarted();
      await registrationGate;
      return { treeRegistryId: 7, txHash: 'tx-hash-7', network: 'testnet' as const };
    });

    const first = retryTreeTagRegistration(pool, treeEvent.id, owner, failed.id, slowRegister);
    await registrationStarted;
    const second = retryTreeTagRegistration(pool, treeEvent.id, owner, failed.id, slowRegister);
    const settled = Promise.allSettled([first, second]);

    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(slowRegister).toHaveBeenCalledTimes(1);
    releaseRegistration();

    const [firstResult, secondResult] = await settled;
    expect(firstResult).toMatchObject({
      status: 'fulfilled',
      value: { chain_status: 'confirmed', tree_registry_id: 7 },
    });
    expect(secondResult.status).toBe('rejected');
    if (secondResult.status === 'rejected') {
      expect(secondResult.reason).toMatchObject({ status: 409 });
    }
    expect(slowRegister).toHaveBeenCalledTimes(1);
  });
});

describe('volunteer input validation', () => {
  const base = {
    title: 'Event',
    location: 'Park',
    briefing: 'Bring water',
    startsAt: '2026-10-22T10:00:00Z',
    endsAt: '2026-10-22T11:00:00Z',
  };

  it('rejects invalid roles, addresses, fractional/negative minutes and event times', () => {
    expect(signupSchema.safeParse({ name: 'Pat', email: 'bad', role: 'digger' }).success).toBe(
      false
    );
    expect(
      signupSchema.safeParse({ name: 'Pat', email: 'pat@example.test', role: 'admin' }).success
    ).toBe(false);
    for (const minutes of [-1, 0, 1.5, 1441])
      expect(
        updateSchema.safeParse({ action: 'hours', volunteerId: randomUUID(), minutes }).success
      ).toBe(false);
    expect(
      eventSchema.safeParse({
        ...base,
        capacity: 25,
        requirements: 'Bring gloves',
        endsAt: '2026-10-22T09:00:00Z',
      }).success
    ).toBe(false);
  });

  it('requires an event capacity and attendee requirements for listings', () => {
    expect(
      eventSchema.safeParse({ ...base, capacity: 25, requirements: 'Bring gloves' }).success
    ).toBe(true);
    expect(eventSchema.safeParse(base).success).toBe(false);
    for (const capacity of [0, -5, 1.5, Number.NaN])
      expect(
        eventSchema.safeParse({ ...base, capacity, requirements: 'Bring gloves' }).success
      ).toBe(false);
    expect(eventSchema.safeParse({ ...base, capacity: 10, requirements: '' }).success).toBe(false);
    expect(
      eventSchema.safeParse({ ...base, capacity: 10, requirements: 'x'.repeat(2001) }).success
    ).toBe(false);
  });
});
