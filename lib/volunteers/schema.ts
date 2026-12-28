import { z } from 'zod';

export const VOLUNTEER_ROLES = ['digger', 'photographer', 'team-lead'] as const;
export const STELLAR_WALLET_PATTERN = /^G[A-Z2-7]{55}$/;
export const eventIdSchema = z.uuid();
export const eventSchema = z
  .object({
    title: z.string().trim().min(1).max(120),
    location: z.string().trim().min(1).max(300),
    briefing: z.string().trim().min(1).max(5000),
    capacity: z.number().int().min(1).max(10000),
    requirements: z.string().trim().min(1).max(2000),
    startsAt: z.iso.datetime({ offset: true }),
    endsAt: z.iso.datetime({ offset: true }),
  })
  .refine(
    (value) => {
      const duration = Date.parse(value.endsAt) - Date.parse(value.startsAt);
      return duration >= 60000 && duration <= 86400000;
    },
    { message: 'Events must last between one minute and 24 hours' }
  );
export const signupSchema = z.object({
  name: z.string().trim().min(1).max(100),
  email: z
    .email()
    .max(254)
    .transform((value) => value.toLowerCase()),
  role: z.enum(VOLUNTEER_ROLES),
});
export const updateSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('role'), volunteerId: z.uuid(), role: z.enum(VOLUNTEER_ROLES) }),
  z.object({
    action: z.literal('hours'),
    volunteerId: z.uuid(),
    minutes: z.number().int().min(1).max(1440),
  }),
]);
export const attendanceCheckInSchema = z.object({
  code: z.string().trim().min(16).max(300),
});
export const treeTagSchema = z.object({
  species: z.string().trim().min(1).max(100),
  volunteerId: z.uuid().optional(),
  planterWallet: z
    .string()
    .trim()
    .regex(STELLAR_WALLET_PATTERN, 'Enter a valid Stellar wallet address')
    .optional(),
  latitude: z.number().finite().min(-90).max(90).optional(),
  longitude: z.number().finite().min(-180).max(180).optional(),
  notes: z.string().trim().max(500).optional(),
});
export const treeTagActionSchema = z.object({
  action: z.literal('register'),
  tagId: z.uuid(),
});

export interface PlantingEvent {
  id: string;
  coordinator_wallet: string;
  title: string;
  location: string;
  briefing: string;
  /** Maximum number of volunteers that may RSVP. */
  capacity: number;
  /** What attendees must bring or satisfy to take part. */
  requirements: string;
  starts_at: string;
  ends_at: string;
  /** Number of RSVPs recorded so far (attached by list/detail queries). */
  volunteer_count: number;
}
export interface Volunteer {
  id: string;
  event_id: string;
  wallet: string;
  name: string;
  email: string;
  role: (typeof VOLUNTEER_ROLES)[number];
  minutes: number | null;
  briefing_sent_at: string | null;
  confirmation_sent_at: string | null;
  attendance_token?: string | null;
  attendance_qr?: string | null;
  checked_in_at?: string | null;
}
export interface AttendanceRecord {
  id: string;
  event_id: string;
  volunteer_id: string;
  wallet: string;
  name: string;
  role: (typeof VOLUNTEER_ROLES)[number];
  qr_token: string;
  qr_payload: string;
  checked_in_at: string | null;
  checked_in_by: string | null;
  created_at: string;
}
export interface TreeTag {
  id: string;
  event_id: string;
  asset_id: string;
  species: string;
  qr_payload: string;
  volunteer_id: string | null;
  planter_wallet: string;
  latitude: number | null;
  longitude: number | null;
  notes: string | null;
  created_by_wallet: string;
  chain_network: 'testnet' | 'mainnet';
  chain_status: 'pending' | 'confirmed' | 'failed';
  tree_registry_id: number | null;
  chain_tx_hash: string | null;
  chain_error: string | null;
  created_at: string;
}
export interface EventPhoto {
  id: string;
  event_id: string;
  uploader_wallet: string;
  storage_ref: string;
  caption: string | null;
  created_at: string;
  /** Resolved at read time (CDN/signed S3 URL or IPFS gateway). */
  url?: string | null;
}
