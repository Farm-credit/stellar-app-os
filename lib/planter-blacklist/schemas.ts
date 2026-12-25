import { z } from 'zod';
import { StrKey } from '@stellar/stellar-sdk';
import { BLACKLIST_REASON_CODES } from './types';

export const stellarAddressSchema = z
  .string()
  .trim()
  .refine((value) => StrKey.isValidEd25519PublicKey(value), {
    message: 'Must be a valid Stellar public key (G...)',
  });

export const txHashSchema = z
  .string()
  .trim()
  .regex(/^[0-9a-fA-F]{64}$/, 'Transaction hash must be a 64-character hex string');

export const evidenceMetadataSchema = z.object({
  id: z.string().min(1),
  filename: z.string().min(1).max(255),
  contentType: z.string().min(1).max(100),
  size: z.number().int().positive().max(10 * 1024 * 1024),
  sha256: z.string().regex(/^[0-9a-fA-F]{64}$/),
  url: z.string().optional(),
});

export const submitAppealSchema = z.object({
  address: stellarAddressSchema,
  statement: z
    .string()
    .trim()
    .min(20, 'Please describe your appeal in at least 20 characters')
    .max(5000),
  evidenceIds: z.array(z.string().min(1)).max(5).optional().default([]),
});

export const createFlagSchema = z.object({
  address: stellarAddressSchema,
  reasonCode: z.enum(BLACKLIST_REASON_CODES),
  reasonDetails: z.string().trim().max(2000).optional(),
  reasonHash: z
    .string()
    .trim()
    .regex(/^[0-9a-fA-F]{64}$/, 'Reason hash must be a 64-character hex string')
    .optional(),
  blacklistedBy: z.string().trim().max(200).optional(),
  onchainTxHash: txHashSchema.optional(),
  source: z.enum(['governance', 'onchain', 'admin']).optional().default('governance'),
});

export const appealDecisionSchema = z.object({
  decision: z.enum(['reinstate', 'uphold']),
  txHash: txHashSchema,
  reviewerAddress: z.string().trim().min(1).max(200),
  notes: z.string().trim().max(2000).optional(),
});

export const ALLOWED_EVIDENCE_TYPES = [
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/webp',
] as const;

export const MAX_EVIDENCE_BYTES = 10 * 1024 * 1024;
