import { describe, expect, it } from 'vitest';

import {
  newsletterActionSchema,
  newsletterContentSchema,
  newsletterPreferencesSchema,
} from '../schema';

const CONTENT = {
  edition: '2026-12',
  subject: 'December',
  platformNews: '',
  featuredStory: '',
  speciesSpotlight: '',
  conservationTip: '',
};

describe('newsletter schemas (#1703)', () => {
  it('validates edition months', () => {
    expect(newsletterContentSchema.safeParse(CONTENT).success).toBe(true);
    for (const edition of ['2026-13', '2026-1', '26-12', '2026-00']) {
      expect(newsletterContentSchema.safeParse({ ...CONTENT, edition }).success).toBe(false);
    }
  });

  it('requires a subject and rejects unknown fields', () => {
    expect(newsletterContentSchema.safeParse({ ...CONTENT, subject: '   ' }).success).toBe(false);
    expect(newsletterContentSchema.safeParse({ ...CONTENT, status: 'sent' }).success).toBe(false);
  });

  it('validates actions', () => {
    expect(
      newsletterActionSchema.safeParse({ action: 'schedule', scheduledFor: '2026-12-01T09:00:00Z' })
        .success
    ).toBe(true);
    expect(newsletterActionSchema.safeParse({ action: 'schedule' }).success).toBe(false);
    expect(newsletterActionSchema.safeParse({ action: 'unschedule' }).success).toBe(true);
    expect(newsletterActionSchema.safeParse({ action: 'send-now' }).success).toBe(false);
  });

  it('requires an email to opt in, but not to opt out', () => {
    expect(newsletterPreferencesSchema.safeParse({ optedIn: true, email: '' }).success).toBe(false);
    expect(
      newsletterPreferencesSchema.safeParse({ optedIn: true, email: 'not-an-email' }).success
    ).toBe(false);
    expect(
      newsletterPreferencesSchema.safeParse({ optedIn: true, email: 'a@example.org' }).success
    ).toBe(true);
    expect(newsletterPreferencesSchema.safeParse({ optedIn: false, email: '' }).success).toBe(true);
    expect(
      newsletterPreferencesSchema.safeParse({ optedIn: true, email: 'a@example.org', wallet: 'x' })
        .success
    ).toBe(false);
  });
});
