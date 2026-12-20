import { describe, expect, it } from 'vitest';

import {
  buildSeasonalUpdateUnsubscribeUrl,
  verifySeasonalUpdateUnsubscribeToken,
} from '../seasonal-update-unsubscribe';

describe('Seasonal update unsubscribe links (Issue #1628)', () => {
  it('builds a signed link bound to the sponsor email', () => {
    const url = buildSeasonalUpdateUnsubscribeUrl('https://farmcredit.app/', 'Sponsor@Example.org');
    expect(url).toContain('https://farmcredit.app/api/sponsor/seasonal-updates/unsubscribe?');
    expect(url).toContain('email=sponsor%40example.org');

    const token = new URL(url!).searchParams.get('token');
    expect(token).toBeTruthy();
    expect(verifySeasonalUpdateUnsubscribeToken('sponsor@example.org', token!)).toBe(true);
  });

  it('rejects tokens for another recipient', () => {
    const url = buildSeasonalUpdateUnsubscribeUrl('https://farmcredit.app', 'sponsor@example.org');
    const token = new URL(url!).searchParams.get('token')!;
    expect(verifySeasonalUpdateUnsubscribeToken('someone-else@example.org', token)).toBe(false);
    expect(verifySeasonalUpdateUnsubscribeToken('sponsor@example.org', 'nope')).toBe(false);
    expect(verifySeasonalUpdateUnsubscribeToken('', token)).toBe(false);
  });
});
