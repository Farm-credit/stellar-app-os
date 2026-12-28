// @vitest-environment node
import { beforeEach, describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';

import {
  getSeasonalUpdatePreference,
  resetSeasonalUpdatePreferences,
} from '@/lib/sponsorship/seasonal-update';
import { GET, PUT } from './route';

const EMAIL = 'sponsor@example.org';

const get = (email?: string) =>
  new NextRequest(
    `http://localhost/api/sponsor/seasonal-updates/preferences${
      email === undefined ? '' : `?email=${encodeURIComponent(email)}`
    }`
  );

const put = (body: unknown) =>
  new NextRequest('http://localhost/api/sponsor/seasonal-updates/preferences', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

beforeEach(() => {
  resetSeasonalUpdatePreferences();
});

describe('seasonal update preferences API (#1628)', () => {
  it('returns the default quarterly cadence', async () => {
    const response = await GET(get(EMAIL));
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(await response.json()).toEqual({
      preference: {
        sponsorEmail: EMAIL,
        frequency: 'quarterly',
        updatedAt: '1970-01-01T00:00:00.000Z',
      },
    });
  });

  it('requires a valid sponsor email', async () => {
    expect((await GET(get())).status).toBe(400);
    expect((await GET(get('not-an-email'))).status).toBe(400);
  });

  it('saves the chosen cadence, including opt-out', async () => {
    const saved = await PUT(put({ email: EMAIL, frequency: 'semiannual' }));
    expect(saved.status).toBe(200);
    expect((await saved.json()).preference.frequency).toBe('semiannual');
    expect(getSeasonalUpdatePreference(EMAIL).frequency).toBe('semiannual');

    const optedOut = await PUT(put({ email: EMAIL, frequency: 'off' }));
    expect(optedOut.status).toBe(200);
    expect(getSeasonalUpdatePreference(EMAIL).frequency).toBe('off');
  });

  it('rejects unknown cadences and unexpected fields', async () => {
    expect((await PUT(put({ email: EMAIL, frequency: 'weekly' }))).status).toBe(400);
    expect((await PUT(put({ email: EMAIL, frequency: 'annual', extra: true }))).status).toBe(400);
    expect((await PUT(put({ frequency: 'annual' }))).status).toBe(400);
  });
});
