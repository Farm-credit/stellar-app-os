/**
 * Horizon account lookup and verification for seller payout configurations (#2007).
 *
 * Before a configuration is saved we confirm that:
 *  - every destination address exists as a Stellar account on the network;
 *  - in multi-sig mode, each destination account is configured for the
 *    requested threshold and the configured signers/destination account have
 *    enough weight on Horizon to meet it.
 */
import { networkConfig } from '@/lib/config/network';
import type { HorizonAccountSigner, PayoutAccountInfo, PayoutConfiguration } from './schema';

export interface PayoutVerificationOptions {
  /** Horizon base URL. Defaults to the configured network Horizon URL. */
  horizonUrl?: string;
  /** Injectable fetch for tests. Defaults to global fetch. */
  fetchImpl?: typeof fetch;
  /** Timeout per Horizon request in milliseconds. Defaults to 8000. */
  timeoutMs?: number;
}

export interface PayoutVerificationResult {
  accounts: PayoutAccountInfo[];
}

/** Thrown when Horizon rejects or cannot verify a payout configuration. */
export class PayoutVerificationError extends Error {
  readonly errors: string[];

  constructor(errors: string[]) {
    super(errors[0] ?? 'Payout configuration could not be verified.');
    this.name = 'PayoutVerificationError';
    this.errors = errors;
  }
}

interface HorizonAccountResponse {
  account_id?: string;
  signers?: Array<{ key?: string; weight?: number; type?: string }>;
  thresholds?: { low_threshold?: number; med_threshold?: number; high_threshold?: number };
}

export async function lookupHorizonAccount(
  address: string,
  options: PayoutVerificationOptions = {}
): Promise<PayoutAccountInfo | null> {
  const horizonUrl = (options.horizonUrl ?? networkConfig.horizonUrl ?? '').replace(/\/+$/, '');
  if (!horizonUrl) {
    throw new PayoutVerificationError([
      'Horizon URL is not configured. Cannot verify payout addresses.',
    ]);
  }
  const fetchImpl = options.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), options.timeoutMs ?? 8000);

  try {
    const response = await fetchImpl(`${horizonUrl}/accounts/${encodeURIComponent(address)}`, {
      headers: { Accept: 'application/json' },
      signal: controller.signal,
      cache: 'no-store',
    });
    if (response.status === 404) return null;
    if (!response.ok) {
      throw new PayoutVerificationError([
        `Horizon lookup failed for ${address} (HTTP ${response.status}).`,
      ]);
    }
    const body = (await response.json()) as HorizonAccountResponse;
    const signers: HorizonAccountSigner[] = (body.signers ?? [])
      .filter(
        (signer): signer is { key: string; weight?: number; type?: string } =>
          typeof signer.key === 'string'
      )
      .map((signer) => ({
        key: signer.key,
        weight: Number(signer.weight ?? 0),
        type: signer.type,
      }));
    return {
      address,
      signers,
      thresholds: {
        low: Number(body.thresholds?.low_threshold ?? 0),
        medium: Number(body.thresholds?.med_threshold ?? 0),
        high: Number(body.thresholds?.high_threshold ?? 0),
      },
    };
  } catch (error) {
    if (error instanceof PayoutVerificationError) throw error;
    const message =
      error instanceof Error && error.name === 'AbortError'
        ? `Horizon lookup timed out for ${address}.`
        : `Horizon lookup failed for ${address}.`;
    throw new PayoutVerificationError([message]);
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Verify a payout configuration against Horizon. Throws
 * PayoutVerificationError with every problem found so the UI can show them.
 */
export async function verifyPayoutConfiguration(
  config: PayoutConfiguration,
  options: PayoutVerificationOptions = {}
): Promise<PayoutVerificationResult> {
  const errors: string[] = [];
  const accounts: PayoutAccountInfo[] = [];

  for (const destination of config.destinations) {
    let account: PayoutAccountInfo | null;
    try {
      account = await lookupHorizonAccount(destination.address, options);
    } catch (error) {
      if (error instanceof PayoutVerificationError) {
        errors.push(...error.errors);
        continue;
      }
      errors.push(`Could not verify ${destination.address} on Horizon.`);
      continue;
    }
    if (!account) {
      errors.push(`Payout address ${destination.address} was not found on Horizon.`);
      continue;
    }
    accounts.push(account);
  }

  if (config.mode === 'multisig' && config.multisig) {
    const { threshold, signers } = config.multisig;
    const configuredKeys = new Set(signers.map((signer) => signer.key));

    if (accounts.length === 0) {
      errors.push('No destination accounts were verified for multi-sig configuration.');
    }

    for (const account of accounts) {
      const accountSigners = new Map(account.signers.map((signer) => [signer.key, signer.weight]));

      // The destination's own key is an implicit master signer on Horizon.
      if (!accountSigners.has(account.address)) {
        accountSigners.set(account.address, 1);
      }

      for (const signer of signers) {
        const horizonWeight = accountSigners.get(signer.key);
        if (horizonWeight === undefined) {
          errors.push(
            `Signer ${signer.key} is not a signer on account ${account.address} on Horizon.`
          );
        } else if (signer.weight > horizonWeight) {
          errors.push(
            `Signer ${signer.key} has weight ${horizonWeight} on Horizon, below the configured weight ${signer.weight}.`
          );
        }
      }

      if (threshold > account.thresholds.medium) {
        errors.push(
          `Account ${account.address} has a medium threshold of ${account.thresholds.medium} on Horizon, below the configured threshold ${threshold}.`
        );
      }

      const matchingWeight = account.signers
        .filter((signer) => configuredKeys.has(signer.key))
        .reduce((sum, signer) => sum + signer.weight, 0);
      if (matchingWeight < threshold) {
        errors.push(
          `Configured signers on ${account.address} have total weight ${matchingWeight} on Horizon, below the required threshold ${threshold}.`
        );
      }
    }
  }

  if (errors.length > 0) {
    throw new PayoutVerificationError(errors);
  }

  return { accounts };
}
