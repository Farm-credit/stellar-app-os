// @vitest-environment node
import { beforeEach, describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';

import {
  getSeasonalUpdatePreference,
  resetSeasonalUpdatePreferences,
  setSeasonalUpdatePreference,
} from '@/lib/sponsorship/seasonal-update';
import { buildSeasonalUpdateUnsubscribeUrl } from '@/lib/sponsorship/seasonal-update-unsubscribe';
import { GET, POST } from './route';

const EMAIL = 'sponsor@example.org';

function unsubscribeUrl(email = EMAIL, token?: string): string {
  const signed = buildSeasonalUpdateUnsubscribeUrl('http://localhost', email)!;
  const url = new URL(signed);
  if (token !== undefined) url.searchParams.set('token', token);
  return url.toString();
}

const request = (url: string, method = 'GET') => new NextRequest(url, { method });

beforeEach(() => {
  resetSeasonalUpdatePreferences();
  setSeasonalUpdatePreference(EMAIL, 'quarterly');
});

describe('seasonal update unsubscribe route (#1628)', () => {
  it('opts the sponsor out of seasonal updates', async () => {
    const response = await GET(request(unsubscribeUrl()));
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('text/html');
    expect(await response.text()).toContain('You are unsubscribed');
    expect(getSeasonalUpdatePreference(EMAIL).frequency).toBe('off');
  });

  it('supports RFC 8058 one-click POST', async () => {
    const response = await POST(request(unsubscribeUrl(), 'POST'));
    expect(response.status).toBe(200);
    expect(getSeasonalUpdatePreference(EMAIL).frequency).toBe('off');
  });

  it('rejects incomplete links', async () => {
    expect(
      (await GET(request('http://localhost/api/sponsor/seasonal-updates/unsubscribe'))).status
    ).toBe(400);
  });

  it('rejects tokens signed for another recipient', async () => {
    const response = await GET(request(unsubscribeUrl(EMAIL, 'tampered')));
    expect(response.status).toBe(401);
    expect(getSeasonalUpdatePreference(EMAIL).frequency).toBe('quarterly');
  });
});
