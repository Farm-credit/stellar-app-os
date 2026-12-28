/**
 * Seller payout wallet configuration (#2007): shared types and validation.
 * Safe to import from client components (no server-only dependencies).
 */
import { z } from 'zod';
import { StrKey } from '@stellar/stellar-sdk';

export const MAX_PAYOUT_DESTINATIONS = 20;
export const MAX_MULTISIG_SIGNERS = 20;

const stellarAddress = z
  .string()
  .trim()
  .refine((value) => StrKey.isValidEd25519PublicKey(value), {
    message: 'Enter a valid Stellar public key (starts with G).',
  });

/** A single payout destination and its share of sale proceeds. */
export const payoutDestinationSchema = z
  .object({
    address: stellarAddress,
    /** Percentage of the sale proceeds. Must be > 0 and <= 100. */
    percentage: z
      .number()
      .finite('Percentage must be a number.')
      .gt(0, 'Percentage must be greater than 0.')
      .lte(100, 'Percentage must not exceed 100.'),
    label: z.string().trim().max(80).optional(),
  })
  .strict();

export type PayoutDestination = z.infer<typeof payoutDestinationSchema>;

/** A signer entry expected on a multi-sig destination account. */
export const payoutSignerSchema = z
  .object({
    key: stellarAddress,
    weight: z.number().int('Weight must be a whole number.').min(1).max(255),
  })
  .strict();

export type PayoutSigner = z.infer<typeof payoutSignerSchema>;

export const payoutConfigurationSchema = z
  .object({
    mode: z.enum(['split', 'multisig']),
    destinations: z
      .array(payoutDestinationSchema)
      .min(1, 'Add at least one payout address.')
      .max(MAX_PAYOUT_DESTINATIONS, `Add at most ${MAX_PAYOUT_DESTINATIONS} payout addresses.`),
    /** Required when mode is "multisig". Must be null or omitted for "split". */
    multisig: z
      .object({
        threshold: z
          .number()
          .int('Threshold must be a whole number.')
          .min(1, 'Threshold must be at least 1.')
          .max(255, 'Threshold must not exceed 255.'),
        signers: z
          .array(payoutSignerSchema)
          .min(2, 'A multi-sig account needs at least two signers.')
          .max(MAX_MULTISIG_SIGNERS, `Add at most ${MAX_MULTISIG_SIGNERS} signers.`),
      })
      .strict()
      .nullable()
      .optional(),
  })
  .strict()
  .superRefine((config, ctx) => {
    const total = config.destinations.reduce((sum, entry) => sum + entry.percentage, 0);
    if (Math.abs(total - 100) > 1e-6) {
      ctx.addIssue({
        code: 'custom',
        path: ['destinations'],
        message: `Payout percentages must add up to 100% (currently ${Number(total.toFixed(2))}%).`,
      });
    }

    const seen = new Set<string>();
    config.destinations.forEach((entry, index) => {
      if (seen.has(entry.address)) {
        ctx.addIssue({
          code: 'custom',
          path: ['destinations', index, 'address'],
          message: 'Each payout address can appear only once.',
        });
      }
      seen.add(entry.address);
    });

    if (config.mode === 'multisig') {
      if (!config.multisig) {
        ctx.addIssue({
          code: 'custom',
          path: ['multisig'],
          message: 'Multi-sig signers and threshold are required in multi-sig mode.',
        });
        return;
      }
      const totalWeight = config.multisig.signers.reduce((sum, signer) => sum + signer.weight, 0);
      if (config.multisig.threshold > totalWeight) {
        ctx.addIssue({
          code: 'custom',
          path: ['multisig', 'threshold'],
          message: 'Threshold cannot be greater than the total signer weight.',
        });
      }
      const signerKeys = new Set<string>();
      config.multisig.signers.forEach((signer, index) => {
        if (signerKeys.has(signer.key)) {
          ctx.addIssue({
            code: 'custom',
            path: ['multisig', 'signers', index, 'key'],
            message: 'Each signer can appear only once.',
          });
        }
        signerKeys.add(signer.key);
      });
    } else if (config.multisig) {
      ctx.addIssue({
        code: 'custom',
        path: ['multisig'],
        message: 'Multi-sig settings are only allowed in multi-sig mode.',
      });
    }
  });

export type PayoutConfiguration = z.infer<typeof payoutConfigurationSchema>;

export const payoutConfigurationUpdateSchema = payoutConfigurationSchema;

export const EMPTY_PAYOUT_CONFIGURATION: PayoutConfiguration = {
  mode: 'split',
  destinations: [{ address: '', percentage: 100 }],
  multisig: null,
};

/** One signer returned by Horizon for an account. */
export interface HorizonAccountSigner {
  key: string;
  weight: number;
  type?: string;
}

export interface PayoutAccountInfo {
  address: string;
  signers: HorizonAccountSigner[];
  thresholds: {
    low: number;
    medium: number;
    high: number;
  };
}
