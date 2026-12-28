'use client';

import { useEffect, useState, type FormEvent } from 'react';
import {
  VOLUNTEER_ROLES,
  type AttendanceRecord,
  type EventPhoto,
  type PlantingEvent,
  type TreeTag,
  type Volunteer,
} from '@/lib/volunteers/schema';
import QRCodeScanner from '@/components/QRCodeScanner';
import { QrCode } from '@/components/atoms/QrCode';

const field = 'w-full rounded-lg border border-gray-300 bg-white p-3 text-gray-900';
const button = 'rounded-lg bg-stellar-purple px-4 py-2 font-medium text-white disabled:opacity-50';
async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`/api/planting/events${path}`, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...init?.headers },
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Request failed');
  return data as T;
}
function date(value: string) {
  return new Date(value).toLocaleString();
}
function roleLabel(value: string) {
  return value === 'team-lead' ? 'Team lead' : value.charAt(0).toUpperCase() + value.slice(1);
}

export function VolunteerCoordination() {
  const [events, setEvents] = useState<PlantingEvent[]>([]);
  const [wallet, setWallet] = useState('');
  const [selected, setSelected] = useState<PlantingEvent | null>(null);
  const [volunteers, setVolunteers] = useState<Volunteer[]>([]);
  const [photos, setPhotos] = useState<EventPhoto[]>([]);
  const [attendance, setAttendance] = useState<AttendanceRecord[]>([]);
  const [treeTags, setTreeTags] = useState<TreeTag[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    api<{ events: PlantingEvent[] }>('')
      .then((data) => setEvents(data.events))
      .catch((error: Error) => setError(error.message));
    api<{ wallet: string }>('/session')
      .then((data) => setWallet(data.wallet))
      .catch(() => {});
  }, []);

  async function act(action: () => Promise<void>) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await action();
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Please try again');
    } finally {
      setBusy(false);
    }
  }
  async function loadEvent(id: string) {
    const data = await api<{ event: PlantingEvent; volunteers: Volunteer[] }>(`/${id}`);
    setSelected(data.event ?? null);
    setVolunteers(data.volunteers ?? []);
    setCreating(false);
    try {
      const gallery = await api<{ photos: EventPhoto[] }>(`/${id}/photos`);
      setPhotos(gallery.photos ?? []);
    } catch {
      setPhotos([]);
    }
    try {
      const passes = await api<{ attendance: AttendanceRecord[] }>(`/${id}/attendance`);
      setAttendance(passes.attendance ?? []);
    } catch {
      setAttendance([]);
    }
    try {
      const tags = await api<{ treeTags: TreeTag[] }>(`/${id}/tree-tags`);
      setTreeTags(tags.treeTags ?? []);
    } catch {
      setTreeTags([]);
    }
  }
  async function signIn() {
    const { requestAccess, signMessage } = await import('@stellar/freighter-api');
    const access = await requestAccess();
    if (access.error || !access.address)
      throw new Error('Connect your Freighter wallet to sign in');
    const challenge = await api<{ nonce: string; message: string }>(
      `/session?wallet=${encodeURIComponent(access.address)}`
    );
    const signed = await signMessage(challenge.message, { address: access.address });
    if (signed.error || !signed.signedMessage)
      throw new Error('Please approve the sign-in message in Freighter');
    const session = await api<{ wallet: string }>('/session', {
      method: 'POST',
      body: JSON.stringify({
        wallet: access.address,
        nonce: challenge.nonce,
        signature:
          typeof signed.signedMessage === 'string'
            ? signed.signedMessage
            : signed.signedMessage.toString('base64'),
      }),
    });
    setWallet(session.wallet);
    setNotice('Signed in. Choose an event to join or coordinate.');
  }
  const coordinator = Boolean(wallet && selected?.coordinator_wallet === wallet);
  const own = volunteers.find((volunteer) => volunteer.wallet === wallet);
  const ownAttendance = attendance.find((record) => record.wallet === wallet);
  const ownPass = own?.attendance_qr ?? ownAttendance?.qr_payload ?? null;
  const ownCheckedIn = own?.checked_in_at ?? ownAttendance?.checked_in_at ?? null;
  const ended = Boolean(selected && new Date(selected.ends_at).getTime() <= Date.now());
  const started = Boolean(selected && new Date(selected.starts_at).getTime() <= Date.now());
  const activityOpen = Boolean(
    selected &&
    Date.now() >= new Date(selected.starts_at).getTime() - 30 * 60 * 1000 &&
    Date.now() <= new Date(selected.ends_at).getTime()
  );
  const signedUpCount = selected?.volunteer_count ?? 0;
  const full = Boolean(selected && signedUpCount >= selected.capacity);

  function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void act(async () => {
      const data = await api<{ event: PlantingEvent }>('', {
        method: 'POST',
        body: JSON.stringify({
          title: form.get('title'),
          location: form.get('location'),
          briefing: form.get('briefing'),
          capacity: Number(form.get('capacity')),
          requirements: form.get('requirements'),
          startsAt: new Date(String(form.get('startsAt'))).toISOString(),
          endsAt: new Date(String(form.get('endsAt'))).toISOString(),
        }),
      });
      setEvents((previous) => [data.event, ...previous]);
      await loadEvent(data.event.id);
      setNotice('Event created. Share this page and the event name with volunteers.');
    });
  }
  function join(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    if (!selected) return;
    void act(async () => {
      await api(`/${selected.id}`, {
        method: 'POST',
        body: JSON.stringify(Object.fromEntries(form)),
      });
      await loadEvent(selected.id);
      setNotice(
        'You are signed up. A confirmation email with the date, location, and requirements is on its way; your briefing follows before the event.'
      );
    });
  }
  function uploadPhoto(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    // Capture the element now: currentTarget is nulled once this handler returns.
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    if (!selected) return;
    void act(async () => {
      // Multipart upload: the browser must set the boundary, so skip JSON headers.
      const response = await fetch(`/api/planting/events/${selected.id}/photos`, {
        method: 'POST',
        body: form,
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Upload failed');
      const gallery = await api<{ photos: EventPhoto[] }>(`/${selected.id}/photos`);
      setPhotos(gallery.photos);
      formElement.reset();
      setNotice('Photo uploaded to the event gallery.');
    });
  }
  async function update(input: Record<string, unknown>) {
    if (!selected) return;
    await api(`/${selected.id}`, { method: 'PATCH', body: JSON.stringify(input) });
    await loadEvent(selected.id);
    setNotice('Volunteer record updated.');
  }
  function checkIn(code: string) {
    if (!selected) return;
    void act(async () => {
      const data = await api<{ attendance: AttendanceRecord }>(`/${selected.id}/attendance`, {
        method: 'POST',
        body: JSON.stringify({ code }),
      });
      setAttendance((previous) => {
        const index = previous.findIndex((record) => record.id === data.attendance.id);
        if (index === -1) return [data.attendance, ...previous];
        const next = [...previous];
        next[index] = data.attendance;
        return next;
      });
      setVolunteers((previous) =>
        previous.map((volunteer) =>
          volunteer.id === data.attendance.volunteer_id
            ? { ...volunteer, checked_in_at: data.attendance.checked_in_at }
            : volunteer
        )
      );
      setNotice(`${data.attendance.name} checked in.`);
    });
  }
  function tagTree(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    if (!selected) return;
    const species = String(form.get('species') ?? '').trim();
    const volunteerId = String(form.get('volunteerId') ?? '').trim();
    const planterWallet = String(form.get('planterWallet') ?? '').trim();
    const notes = String(form.get('notes') ?? '').trim();
    const payload: Record<string, unknown> = { species };
    if (volunteerId) payload.volunteerId = volunteerId;
    else if (planterWallet) payload.planterWallet = planterWallet;
    if (notes) payload.notes = notes;
    void act(async () => {
      const data = await api<{ treeTag: TreeTag }>(`/${selected.id}/tree-tags`, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setTreeTags((previous) => [data.treeTag, ...previous]);
      formElement.reset();
      if (data.treeTag.chain_status === 'confirmed') {
        setNotice(
          `Tree ${data.treeTag.asset_id} tagged and registered on ${data.treeTag.chain_network}.`
        );
      } else {
        setError(
          `Tree ${data.treeTag.asset_id} was tagged, but on-chain registration failed: ${
            data.treeTag.chain_error ?? 'please retry'
          }`
        );
      }
    });
  }
  function retryTreeTag(tagId: string) {
    if (!selected) return;
    void act(async () => {
      const data = await api<{ treeTag: TreeTag }>(`/${selected.id}/tree-tags`, {
        method: 'PATCH',
        body: JSON.stringify({ action: 'register', tagId }),
      });
      setTreeTags((previous) =>
        previous.map((tag) => (tag.id === data.treeTag.id ? data.treeTag : tag))
      );
      if (data.treeTag.chain_status === 'confirmed') {
        setNotice(`Tree ${data.treeTag.asset_id} registered on-chain.`);
      } else {
        setError(
          `On-chain registration still failed: ${data.treeTag.chain_error ?? 'please try again'}`
        );
      }
    });
  }

  return (
    <main className="mx-auto max-w-6xl space-y-6 px-4 py-10">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="font-semibold text-stellar-purple">Grow together</p>
          <h1 className="text-3xl font-bold">Planting events</h1>
          <p className="mt-2 text-gray-600">
            Join a crew, prepare for planting day, and record your contribution.
          </p>
        </div>
        <div className="flex gap-3">
          {wallet ? (
            <>
              <button
                className={button}
                disabled={busy}
                onClick={() => {
                  setCreating(true);
                  setSelected(null);
                  setPhotos([]);
                }}
              >
                Create event
              </button>
              <button
                className="underline"
                disabled={busy}
                onClick={() =>
                  void act(async () => {
                    await api('/session', { method: 'DELETE' });
                    setWallet('');
                    setSelected(null);
                    setVolunteers([]);
                    setPhotos([]);
                    setCreating(false);
                  })
                }
              >
                Sign out
              </button>
            </>
          ) : (
            <button className={button} disabled={busy} onClick={() => void act(signIn)}>
              Sign in with Freighter
            </button>
          )}
        </div>
      </header>
      {error && (
        <p role="alert" className="rounded-lg bg-red-50 p-4 text-red-800">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="rounded-lg bg-green-50 p-4 text-green-800">
          {notice}
        </p>
      )}
      {busy && <p role="status">Saving or loading…</p>}
      <div className="grid gap-6 md:grid-cols-[minmax(220px,1fr)_2fr]">
        <section aria-label="Events" className="space-y-3">
          {events.length === 0 && <p>No events yet. Sign in to organize the first planting day.</p>}
          {events.map((event) => (
            <button
              key={event.id}
              disabled={busy || !wallet}
              onClick={() => void act(() => loadEvent(event.id))}
              className="w-full rounded-xl border p-4 text-left hover:border-stellar-purple disabled:cursor-default"
            >
              <h2 className="font-bold">{event.title}</h2>
              <p>{event.location}</p>
              <p className="mt-2 text-sm text-gray-600">{date(event.starts_at)}</p>
              <p className="text-sm text-gray-600">
                {event.volunteer_count ?? 0}/{event.capacity} volunteers
              </p>
              <p className="text-sm text-stellar-purple">
                {event.coordinator_wallet === wallet
                  ? 'You coordinate this event'
                  : wallet
                    ? 'View and join'
                    : 'Sign in to join'}
              </p>
            </button>
          ))}
        </section>
        <section className="rounded-xl border p-5" aria-label="Event details">
          {creating ? (
            <form onSubmit={create} className="space-y-4">
              <h2 className="text-xl font-bold">Organize a planting event</h2>
              <label className="block">
                Event name
                <input className={field} name="title" required maxLength={120} />
              </label>
              <label className="block">
                Meeting location
                <input className={field} name="location" required maxLength={300} />
              </label>
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="block">
                  Starts (your local time)
                  <input className={field} name="startsAt" type="datetime-local" required />
                </label>
                <label className="block">
                  Ends (your local time)
                  <input className={field} name="endsAt" type="datetime-local" required />
                </label>
              </div>
              <label className="block">
                Volunteer capacity
                <input
                  className={field}
                  name="capacity"
                  type="number"
                  min={1}
                  max={10000}
                  required
                  defaultValue={40}
                />
              </label>
              <label className="block">
                Requirements for volunteers
                <textarea
                  className={field}
                  name="requirements"
                  required
                  maxLength={2000}
                  rows={3}
                  placeholder="What to bring, age limits, safety gear, and any skills needed"
                />
              </label>
              <label className="block">
                Volunteer briefing
                <textarea
                  className={field}
                  name="briefing"
                  required
                  maxLength={5000}
                  rows={5}
                  placeholder="Meeting point, what to bring, safety instructions, and coordinator contact"
                />
              </label>
              <p className="text-sm text-gray-600">
                Volunteers can join as diggers, photographers, or team leads up to the capacity you
                set. Each RSVP receives an instant confirmation email with the logistics; briefings
                are emailed within 24 hours of the start.
              </p>
              <button className={button} disabled={busy}>
                Create event
              </button>
            </form>
          ) : selected ? (
            <div className="space-y-5">
              <div>
                <h2 className="text-2xl font-bold">{selected.title}</h2>
                <p>{selected.location}</p>
                <p>
                  {date(selected.starts_at)} – {date(selected.ends_at)}
                </p>
                <p className="mt-1 text-sm font-medium text-stellar-purple">
                  {signedUpCount} of {selected.capacity} volunteer spots filled
                  {full && !started ? ' — event is full' : ''}
                </p>
              </div>
              <div>
                <h3 className="font-semibold">Requirements</h3>
                <p className="whitespace-pre-wrap">{selected.requirements}</p>
              </div>
              <div>
                <h3 className="font-semibold">Planting-day briefing</h3>
                <p className="whitespace-pre-wrap">{selected.briefing}</p>
              </div>
              {own && ownPass && (
                <div className="space-y-3 rounded-lg border p-4">
                  <h3 className="font-bold">Your attendance pass</h3>
                  <p className="text-sm text-gray-600">
                    Show this QR code to the event coordinator when you arrive on site.
                  </p>
                  <div className="flex flex-wrap items-center gap-4">
                    <QrCode value={ownPass} size={144} />
                    <div className="min-w-0 space-y-1">
                      <p className="break-all font-mono text-xs text-gray-600">{ownPass}</p>
                      <p className="text-sm">
                        {ownCheckedIn ? `Checked in ${date(ownCheckedIn)}` : 'Not checked in yet'}
                      </p>
                    </div>
                  </div>
                </div>
              )}
              {coordinator && activityOpen && (
                <div className="space-y-3 rounded-lg border p-4">
                  <h3 className="font-bold">QR attendance check-in</h3>
                  <p className="text-sm text-gray-600">
                    Scan a volunteer&apos;s attendance pass to record their arrival.
                  </p>
                  <QRCodeScanner
                    autoStart={false}
                    manualLabel="Attendance QR code or pass token"
                    onResult={(result) => checkIn('url' in result ? result.url : result.address)}
                  />
                </div>
              )}
              {!own && !started && !full && (
                <form onSubmit={join} className="space-y-3">
                  <h3 className="font-bold">Join this event</h3>
                  <label className="block">
                    Your name
                    <input className={field} name="name" required maxLength={100} />
                  </label>
                  <label className="block">
                    Confirmation email
                    <input className={field} name="email" type="email" required maxLength={254} />
                  </label>
                  <label className="block">
                    Preferred role
                    <select className={field} name="role">
                      {VOLUNTEER_ROLES.map((role) => (
                        <option key={role} value={role}>
                          {roleLabel(role)}
                        </option>
                      ))}
                    </select>
                  </label>
                  <p className="text-sm">
                    Your contact details are visible only to you and this event’s coordinator. A
                    confirmation email with the logistics arrives as soon as you sign up.
                  </p>
                  <button disabled={busy} className={button}>
                    Sign up
                  </button>
                </form>
              )}
              {!own && !started && full && (
                <p className="rounded-lg bg-amber-50 p-3 text-amber-900">
                  This event has reached its volunteer capacity.
                </p>
              )}
              {started && !own && <p>Sign-up has closed for this event.</p>}
              <h3 className="font-bold">
                {coordinator ? `Volunteer roster (${volunteers.length})` : 'Your registration'}
              </h3>
              {volunteers.map((volunteer) => (
                <div className="space-y-2 rounded-lg border p-4" key={volunteer.id}>
                  <p className="font-semibold">{volunteer.name}</p>
                  <p className="break-all text-sm">{volunteer.email}</p>
                  {coordinator && !started ? (
                    <label className="block">
                      Assigned role for {volunteer.name}
                      <select
                        className={field}
                        value={volunteer.role}
                        disabled={busy}
                        onChange={(event) =>
                          void act(() =>
                            update({
                              action: 'role',
                              volunteerId: volunteer.id,
                              role: event.target.value,
                            })
                          )
                        }
                      >
                        {VOLUNTEER_ROLES.map((role) => (
                          <option key={role} value={role}>
                            {roleLabel(role)}
                          </option>
                        ))}
                      </select>
                    </label>
                  ) : (
                    <p>{roleLabel(volunteer.role)}</p>
                  )}
                  <p className="text-sm">
                    {volunteer.checked_in_at
                      ? `Checked in ${date(volunteer.checked_in_at)}`
                      : 'Not checked in'}
                  </p>
                  <p className="text-sm">
                    {volunteer.confirmation_sent_at
                      ? 'Confirmation email sent'
                      : 'Confirmation email pending'}
                    {' · '}
                    {volunteer.briefing_sent_at
                      ? 'Briefing sent'
                      : started
                        ? 'Briefing delivery window closed'
                        : 'Briefing scheduled before the event'}
                  </p>
                  <p>
                    Hours contributed:{' '}
                    {volunteer.minutes === null
                      ? 'Not logged'
                      : (volunteer.minutes / 60).toFixed(2)}
                  </p>
                  {ended ? (
                    <form
                      className="flex flex-wrap items-end gap-2"
                      onSubmit={(event) => {
                        event.preventDefault();
                        const form = new FormData(event.currentTarget);
                        void act(() =>
                          update({
                            action: 'hours',
                            volunteerId: volunteer.id,
                            minutes: Number(form.get('minutes')),
                          })
                        );
                      }}
                    >
                      <label>
                        Minutes volunteered
                        <input
                          className={field}
                          name="minutes"
                          type="number"
                          min="1"
                          max={Math.floor(
                            (Date.parse(selected.ends_at) - Date.parse(selected.starts_at)) / 60000
                          )}
                          step="1"
                          required
                          defaultValue={volunteer.minutes ?? ''}
                        />
                      </label>
                      <button disabled={busy} className={button}>
                        Save hours
                      </button>
                    </form>
                  ) : (
                    <p className="text-sm text-gray-600">
                      Hours logging opens after the event ends.
                    </p>
                  )}
                </div>
              ))}
              {coordinator && activityOpen && (
                <form onSubmit={tagTree} className="space-y-3 rounded-lg border p-4">
                  <h3 className="font-bold">Tag planted trees</h3>
                  <p className="text-sm text-gray-600">
                    Generate a unique tree asset identifier and QR tag for each tree planted during
                    this workday. Tags are registered with the Soroban tree registry.
                  </p>
                  <label className="block">
                    Tree species
                    <input className={field} name="species" required maxLength={100} />
                  </label>
                  <label className="block">
                    Planted by volunteer (optional)
                    <select className={field} name="volunteerId">
                      <option value="">Coordinator or unregistered planter</option>
                      {volunteers.map((volunteer) => (
                        <option key={volunteer.id} value={volunteer.id}>
                          {volunteer.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="block">
                    Planter wallet (optional)
                    <input
                      className={field}
                      name="planterWallet"
                      placeholder="G..."
                      maxLength={56}
                    />
                  </label>
                  <label className="block">
                    Notes (optional)
                    <textarea className={field} name="notes" maxLength={500} rows={2} />
                  </label>
                  <button disabled={busy} className={button}>
                    Generate tree tag
                  </button>
                </form>
              )}
              {treeTags.length > 0 && (
                <div className="space-y-3">
                  <h3 className="font-bold">Tree tags ({treeTags.length})</h3>
                  {treeTags.map((tag) => (
                    <div
                      key={tag.id}
                      className="grid gap-3 rounded-lg border p-4 sm:grid-cols-[auto_1fr]"
                    >
                      <QrCode value={tag.qr_payload} size={112} />
                      <div className="min-w-0 space-y-1">
                        <p className="break-all font-semibold">{tag.asset_id}</p>
                        <p className="text-sm">
                          {tag.species} · Planter {tag.planter_wallet}
                        </p>
                        <p className="break-all font-mono text-xs text-gray-600">
                          {tag.qr_payload}
                        </p>
                        <p className="text-sm">
                          Chain: {tag.chain_network} ·{' '}
                          {tag.chain_status === 'confirmed'
                            ? 'Registered on-chain'
                            : tag.chain_status === 'failed'
                              ? 'Registration failed'
                              : 'Registration pending'}
                        </p>
                        {tag.tree_registry_id !== null && (
                          <p className="text-sm">Tree registry #{tag.tree_registry_id}</p>
                        )}
                        {tag.chain_tx_hash && (
                          <a
                            className="block break-all text-sm underline"
                            href={`https://stellar.expert/explorer/${tag.chain_network}/tx/${tag.chain_tx_hash}`}
                            target="_blank"
                            rel="noreferrer"
                          >
                            View transaction {tag.chain_tx_hash}
                          </a>
                        )}
                        {tag.chain_error && (
                          <p role="alert" className="text-sm text-red-700">
                            {tag.chain_error}
                          </p>
                        )}
                        {coordinator && tag.chain_status !== 'confirmed' && (
                          <button
                            disabled={busy}
                            className={button}
                            onClick={() => retryTreeTag(tag.id)}
                          >
                            Retry on-chain registration
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
              {coordinator && ended && (
                <form onSubmit={uploadPhoto} className="space-y-3 rounded-lg border p-4">
                  <h3 className="font-bold">Post-event photos</h3>
                  <p className="text-sm text-gray-600">
                    Upload photos from the planting day. They appear in the public event gallery for
                    sponsors and volunteers.
                  </p>
                  <label className="block">
                    Photo (JPEG, PNG, or WebP, max 8 MB)
                    <input
                      className={field}
                      type="file"
                      name="photo"
                      accept="image/jpeg,image/png,image/webp"
                      required
                    />
                  </label>
                  <label className="block">
                    Caption (optional)
                    <input className={field} name="caption" maxLength={300} />
                  </label>
                  <button disabled={busy} className={button}>
                    Upload photo
                  </button>
                </form>
              )}
              {photos.length > 0 && (
                <div className="space-y-3">
                  <h3 className="font-bold">Event photos</h3>
                  <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
                    {photos.map((photo) => (
                      <figure key={photo.id} className="space-y-1">
                        {photo.url ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={photo.url}
                            alt={photo.caption ?? 'Planting event photo'}
                            className="aspect-square w-full rounded-lg object-cover"
                          />
                        ) : (
                          <div className="flex aspect-square w-full items-center justify-center rounded-lg bg-gray-100 text-sm text-gray-500">
                            Photo
                          </div>
                        )}
                        {photo.caption && (
                          <figcaption className="text-sm text-gray-600">{photo.caption}</figcaption>
                        )}
                      </figure>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <p>Choose an event to view its briefing, join the crew, or manage volunteer roles.</p>
          )}
        </section>
      </div>
    </main>
  );
}
