import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { VolunteerCoordination } from './VolunteerCoordination';

const event = {
  id: 'event-1',
  coordinator_wallet: 'owner',
  title: 'Riverbank planting',
  location: 'North gate',
  briefing: 'Bring gloves and drinking water.',
  capacity: 40,
  requirements: 'Bring gloves, wear sturdy shoes, and arrive ten minutes early.',
  volunteer_count: 1,
  starts_at: new Date(Date.now() + 3600000).toISOString(),
  ends_at: new Date(Date.now() + 7200000).toISOString(),
};
const registration = {
  id: 'person-1',
  event_id: event.id,
  wallet: 'volunteer',
  name: 'Pat',
  email: 'pat@example.test',
  role: 'digger',
  minutes: null,
  briefing_sent_at: null,
  confirmation_sent_at: new Date().toISOString(),
};
const fetchMock = vi.fn();
beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockReset();
});
function respond(wallet: string, registrations = [registration], ended = false) {
  const data = ended
    ? { ...event, starts_at: '2020-01-01T10:00:00Z', ends_at: '2020-01-01T12:00:00Z' }
    : event;
  fetchMock.mockImplementation((path: string) =>
    Promise.resolve({
      ok: true,
      json: () =>
        Promise.resolve(
          path.endsWith('/session')
            ? { wallet }
            : path.endsWith('/photos')
              ? { photos: [] }
              : path.endsWith('/event-1')
                ? { event: data, volunteers: registrations }
                : { events: [data] }
        ),
    })
  );
}

describe('volunteer coordination interface', () => {
  it('lets the coordinator assign a role and shows the briefing', async () => {
    respond('owner');
    render(<VolunteerCoordination />);
    fireEvent.click(await screen.findByRole('button', { name: /Riverbank planting/ }));
    const role = await screen.findByLabelText('Assigned role for Pat');
    expect(screen.getByText('Bring gloves and drinking water.')).toBeInTheDocument();
    fireEvent.change(role, { target: { value: 'photographer' } });
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/planting/events/event-1',
        expect.objectContaining({
          method: 'PATCH',
          body: JSON.stringify({ action: 'role', volunteerId: 'person-1', role: 'photographer' }),
        })
      )
    );
  });

  it('shows date, location, capacity, and requirements for the listing', async () => {
    respond('volunteer');
    render(<VolunteerCoordination />);
    fireEvent.click(await screen.findByRole('button', { name: /Riverbank planting/ }));
    const details = await screen.findByLabelText('Event details');
    expect(within(details).getByText(/1 of 40 volunteer spots filled/)).toBeInTheDocument();
    expect(within(details).getByText('North gate')).toBeInTheDocument();
    expect(
      within(details).getByText('Bring gloves, wear sturdy shoes, and arrive ten minutes early.')
    ).toBeInTheDocument();
    expect(screen.getByText(/1\/40 volunteers/)).toBeInTheDocument();
  });

  it('lets a volunteer sign up and confirms the automated email notice', async () => {
    respond('volunteer', []);
    render(<VolunteerCoordination />);
    fireEvent.click(await screen.findByRole('button', { name: /Riverbank planting/ }));
    fireEvent.change(await screen.findByLabelText('Your name'), { target: { value: 'Pat' } });
    fireEvent.change(screen.getByLabelText('Confirmation email'), {
      target: { value: 'pat@example.test' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Sign up' }));
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/planting/events/event-1',
        expect.objectContaining({ method: 'POST' })
      )
    );
    expect(await screen.findByRole('status')).toHaveTextContent(/confirmation email/i);
    expect(screen.queryByLabelText('Assigned role for Pat')).not.toBeInTheDocument();
  });

  it('blocks RSVPs once the event is at capacity', async () => {
    fetchMock.mockImplementation((path: string) =>
      Promise.resolve({
        ok: true,
        json: () =>
          Promise.resolve(
            path.endsWith('/session')
              ? { wallet: 'volunteer' }
              : path.endsWith('/photos')
                ? { photos: [] }
                : path.endsWith('/event-1')
                  ? { event: { ...event, volunteer_count: 40 }, volunteers: [] }
                  : { events: [{ ...event, volunteer_count: 40 }] }
          ),
      })
    );
    render(<VolunteerCoordination />);
    fireEvent.click(await screen.findByRole('button', { name: /Riverbank planting/ }));
    expect(
      await screen.findByText('This event has reached its volunteer capacity.')
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Sign up' })).not.toBeInTheDocument();
    expect(screen.getByText(/40 of 40 volunteer spots filled/)).toBeInTheDocument();
    expect(screen.getByText(/event is full/)).toBeInTheDocument();
  });

  it('lets a signed-in organiser upload post-event photos after the event ends', async () => {
    respond('owner', [registration], true);
    render(<VolunteerCoordination />);
    fireEvent.click(await screen.findByRole('button', { name: /Riverbank planting/ }));
    const fileInput = await screen.findByLabelText(/Photo \(JPEG, PNG, or WebP, max 8 MB\)/);
    const file = new File(['snapshot'], 'planting.png', { type: 'image/png' });
    fireEvent.change(fileInput, { target: { files: [file] } });
    fireEvent.change(screen.getByLabelText('Caption (optional)'), {
      target: { value: 'Seedlings' },
    });
    // Submit directly: jsdom does not reliably run constraint validation on click.
    fireEvent.submit(fileInput.closest('form')!);
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/planting/events/event-1/photos',
        expect.objectContaining({ method: 'POST', body: expect.any(FormData) })
      )
    );
    expect(await screen.findByRole('status')).toHaveTextContent('Photo uploaded');
  });

  it('does not offer photo upload before the event ends or to volunteers', async () => {
    respond('volunteer', [registration]);
    render(<VolunteerCoordination />);
    fireEvent.click(await screen.findByRole('button', { name: /Riverbank planting/ }));
    await screen.findByText('Bring gloves and drinking water.');
    expect(screen.queryByLabelText(/Photo \(JPEG/)).not.toBeInTheDocument();
  });

  it('creates an event listing with capacity and requirements', async () => {
    respond('owner', []);
    fetchMock.mockImplementation((path: string, init?: RequestInit) => {
      const body =
        init?.method === 'POST' && !path.endsWith('/session') && !path.endsWith('/event-1')
          ? {
              event: {
                ...event,
                id: 'event-2',
                title: 'Community day',
                capacity: 30,
                requirements: 'Bring a reusable water bottle.',
                volunteer_count: 0,
              },
            }
          : path.endsWith('/session')
            ? { wallet: 'owner' }
            : path.endsWith('/photos')
              ? { photos: [] }
              : path.endsWith('/event-2')
                ? {
                    event: {
                      ...event,
                      id: 'event-2',
                      title: 'Community day',
                      capacity: 30,
                      requirements: 'Bring a reusable water bottle.',
                      volunteer_count: 0,
                    },
                    volunteers: [],
                  }
                : path.endsWith('/event-1')
                  ? { event, volunteers: [] }
                  : { events: [event] };
      return Promise.resolve({ ok: true, json: () => Promise.resolve(body) });
    });
    render(<VolunteerCoordination />);
    fireEvent.click((await screen.findAllByRole('button', { name: 'Create event' }))[0]);
    fireEvent.change(await screen.findByLabelText('Event name'), {
      target: { value: 'Community day' },
    });
    fireEvent.change(screen.getByLabelText('Meeting location'), {
      target: { value: 'City park' },
    });
    fireEvent.change(screen.getByLabelText('Starts (your local time)'), {
      target: { value: '2030-05-01T09:00' },
    });
    fireEvent.change(screen.getByLabelText('Ends (your local time)'), {
      target: { value: '2030-05-01T12:00' },
    });
    fireEvent.change(screen.getByLabelText('Volunteer capacity'), {
      target: { value: '30' },
    });
    fireEvent.change(screen.getByLabelText('Requirements for volunteers'), {
      target: { value: 'Bring a reusable water bottle.' },
    });
    fireEvent.change(screen.getByLabelText('Volunteer briefing'), {
      target: { value: 'Meet at the north gate.' },
    });
    fireEvent.submit(screen.getByLabelText('Event name').closest('form')!);
    await waitFor(() => {
      const call = (fetchMock.mock.calls as [string, RequestInit][]).find(
        ([path, init]) => path === '/api/planting/events' && init?.method === 'POST'
      );
      expect(call).toBeDefined();
      expect(JSON.parse(String(call![1].body))).toMatchObject({
        capacity: 30,
        requirements: 'Bring a reusable water bottle.',
        title: 'Community day',
        location: 'City park',
      });
    });
  });

  it('opens hours logging after the event and submits integer minutes', async () => {
    respond('volunteer', [registration], true);
    render(<VolunteerCoordination />);
    fireEvent.click(await screen.findByRole('button', { name: /Riverbank planting/ }));
    fireEvent.change(await screen.findByLabelText('Minutes volunteered'), {
      target: { value: '90' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save hours' }));
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/planting/events/event-1',
        expect.objectContaining({
          method: 'PATCH',
          body: JSON.stringify({ action: 'hours', volunteerId: 'person-1', minutes: 90 }),
        })
      )
    );
  });

  it('shows server failures instead of reporting a successful signup', async () => {
    respond('volunteer', []);
    render(<VolunteerCoordination />);
    fireEvent.click(await screen.findByRole('button', { name: /Riverbank planting/ }));
    await screen.findByLabelText('Your name');
    fetchMock.mockResolvedValueOnce({
      ok: false,
      json: () => Promise.resolve({ error: 'Sign-up has closed' }),
    });
    fireEvent.submit(screen.getByRole('button', { name: 'Sign up' }).closest('form')!);
    expect(await screen.findByRole('alert')).toHaveTextContent('Sign-up has closed');
  });
});
