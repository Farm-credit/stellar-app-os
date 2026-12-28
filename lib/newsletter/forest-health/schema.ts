/**
 * Monthly forest health newsletter (#1703): shared types and validation.
 * Safe to import from client components (no server-only dependencies).
 */
import { z } from 'zod';

export const NEWSLETTER_STATUSES = ['draft', 'scheduled', 'sending', 'sent'] as const;
export type NewsletterStatus = (typeof NEWSLETTER_STATUSES)[number];

const MAX_SECTION_LENGTH = 5000;

const section = z.string().trim().max(MAX_SECTION_LENGTH);

export const newsletterContentSchema = z
  .object({
    edition: z
      .string()
      .regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Edition must be a month in YYYY-MM format.'),
    subject: z.string().trim().min(1, 'Subject is required.').max(200),
    platformNews: section,
    featuredStory: section,
    speciesSpotlight: section,
    conservationTip: section,
  })
  .strict();

export type NewsletterContent = z.infer<typeof newsletterContentSchema>;

export const newsletterActionSchema = z.discriminatedUnion('action', [
  z
    .object({ action: z.literal('schedule'), scheduledFor: z.iso.datetime({ offset: true }) })
    .strict(),
  z.object({ action: z.literal('unschedule') }).strict(),
]);

export type NewsletterAction = z.infer<typeof newsletterActionSchema>;

export interface ForestHealthNewsletter extends NewsletterContent {
  id: string;
  status: NewsletterStatus;
  scheduledFor: string | null;
  sentAt: string | null;
  recipientCount: number;
  sentCount: number;
  failedCount: number;
  createdAt: string;
  updatedAt: string;
}

export const newsletterPreferencesSchema = z
  .object({
    optedIn: z.boolean(),
    email: z.union([z.literal(''), z.email().max(254)]),
  })
  .strict()
  .refine((value) => !value.optedIn || value.email.length > 0, {
    message: 'Enter an email address to receive the newsletter.',
    path: ['email'],
  });

export type NewsletterPreferences = z.infer<typeof newsletterPreferencesSchema>;

export const DEFAULT_NEWSLETTER_PREFERENCES: NewsletterPreferences = { optedIn: false, email: '' };

/** One entry in the subscriber's personalised "Your trees" section. */
export interface SponsorTreeUpdate {
  treeRef: string;
  species: string | null;
  region: string | null;
  /** Short human-readable headline, e.g. "Verified this month". */
  headline: string;
  heightCm: number | null;
  photoUrl: string | null;
}

export interface SponsorTreeSummary {
  totalTrees: number;
  updates: SponsorTreeUpdate[];
}
