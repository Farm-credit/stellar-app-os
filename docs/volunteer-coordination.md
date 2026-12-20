# Planting-event volunteer coordination

Open `/planting/events` and sign in with Freighter. Signing the displayed message proves wallet ownership; no transaction or payment is submitted. Any signed-in participant can create an event and becomes its coordinator.

## Planting-day workflow

1. Create an event with a future start/end time, meeting location, volunteer capacity, attendee requirements, and briefing. Include what to bring, safety instructions, and a contact in the briefing. Events last one minute to 24 hours; times entered in the browser are local and stored in UTC. The public listing shows each event's date, location, capacity, requirements, and how many volunteers have RSVP'd.
2. Volunteers select the event and register their name, email, and preferred role: digger, photographer, or team lead. One wallet and one email may register once per event. RSVPs are rejected with `409` once the RSVP count reaches the event's capacity; the event row lock serialises concurrent signups so the limit cannot be oversold.
3. Every successful RSVP triggers an **automated confirmation email** immediately, carrying the event's date, location, capacity, role, requirements, and briefing. Delivery is best-effort: a mail-provider outage never discards a committed RSVP, and `confirmation_sent_at` records successes for monitoring.
4. The coordinator sees that event's roster and can assign roles until the start. Other volunteers see only their own registration and contact details. Public event listings contain no volunteer contact details; event logistics are public.
5. The email worker sends the event's logistics, assigned role, location, and UTC start/end times in the 24 hours before the start. Late signups within that window are included on the next run. A role change queues an updated briefing; edits briefly return a conflict while a delivery lease is active.
6. After the event ends, volunteers or the coordinator record total minutes contributed. Saving again corrects the total rather than adding it twice. Time must be a positive whole number of minutes no greater than the event's duration.
7. After the event ends, the coordinator can upload post-event photos (JPEG/PNG/WebP, 8 MB maximum) with an optional caption. Photos are stored in S3 (falling back to IPFS when only Pinata is configured) and appear in the public event gallery at `GET /api/planting/events/:id/photos` for sponsors and volunteers to view.

## Deployment

- Apply `db/migrations/027_create_planting_event_volunteers.sql` and `db/migrations/034_planting_event_rsvp_photos.sql` through `pnpm db:migrate` after the existing migrations. Migration 034 adds `capacity`, `requirements`, and `confirmation_sent_at` plus the `planting_event_photos` table; no existing data is lost (legacy rows receive a default capacity of 40 and a standard requirements text).
- Configure `DATABASE_URL`, a strong `JWT_SECRET`, `SENDGRID_API_KEY`, and `SENDGRID_FROM_EMAIL` using the existing environment settings. Do not expose these as `NEXT_PUBLIC_*` values.
- Post-event photo uploads additionally require `AWS_S3_BUCKET` (with the usual AWS credentials) or the Pinata IPFS settings. When neither is configured the upload returns `503`.
- Run `pnpm email:volunteers` as a supervised worker process. It runs every five minutes. Alternatively schedule `pnpm email:volunteers:once` every five minutes through your deployment scheduler. Merely running the web server does not start this worker.
- RSVP confirmations are sent inline during the signup request (not by the worker), so `SENDGRID_API_KEY` must be present for confirmations to deliver; signups still succeed without it.
- Missing email configuration fails the worker without marking any messages delivered. Failures retry after five minutes, up to five attempts. Leases expire after fifteen minutes if a worker crashes. Messages are never newly claimed after the event starts.
- A database lease prevents simultaneous normal deliveries across replicas. Delivery is **at least once**, not exactly once: if the provider accepts an email and the process dies before saving the acknowledgement, a later retry can send a duplicate. Monitor worker failures and unacknowledged registrations with five attempts; reset attempts only after investigating the provider failure and only before the event starts.
- Database tables are server-only, with no PUBLIC grants. Use a least-privilege application role with table SELECT/INSERT/UPDATE permissions. Do not expose these tables through a public database API.

## API and authentication

`GET /api/planting/events` lists the latest 100 events with capacity, requirements, and RSVP counts. `POST` creates one (`title`, `location`, `briefing`, `capacity`, `requirements`, `startsAt`, `endsAt`). `GET /api/planting/events/:id` returns event details plus the caller's permitted roster; `POST` registers the caller and sends the confirmation email; `PATCH` accepts either `{action:"role", volunteerId, role}` or `{action:"hours", volunteerId, minutes}`.

`GET /api/planting/events/:id/photos` lists the event's post-event photos with resolved URLs (public). `POST` (multipart `photo`, optional `caption`) uploads a photo; it requires the caller's session and is limited to the event's coordinator after the event has ended (`403`/`409` otherwise, `415` for non-image types, `413` over 8 MB).

Mutations and roster access require the existing signed access-token format. The UI obtains an HttpOnly, SameSite=strict cookie via `/api/planting/events/session`, using the existing single-use nonce store and an origin-bound [SEP-53](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0053.md) message. Cookie-authenticated writes also require the same Origin. API clients may use an existing `Authorization: Bearer` access token; refresh tokens are rejected. The feature refuses authentication when `JWT_SECRET` is absent. Connecting a wallet alone or setting an admin-role cookie does not grant access.

## Verification

Run `pnpm exec vitest run lib/volunteers` for validation/authentication tests, and `pnpm exec vitest run components/organisms/VolunteerCoordination app/api/planting/events` for the interface and photos route. To also run database tests, explicitly set `VOLUNTEER_TEST_DATABASE_URL` to a disposable local PostgreSQL database. Each run creates and drops a uniquely named test schema; it never falls back to `DATABASE_URL`. Tests cover duplicate signups, capacity limits, roster privacy, role authorization, event timing, hours corrections, RSVP confirmation emails, post-event photo authorization, concurrent workers, retry limits, and expired leases. Email delivery and blob storage are mocked; no real emails or uploads are produced by tests.
