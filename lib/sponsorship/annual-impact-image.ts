/**
 * Signed parameters for the shareable annual impact image — Issue #1712
 *
 * The image route renders stats straight from the query string so it can be
 * served statelessly to email clients and social crawlers. An HMAC signature
 * stops anyone from minting a branded card with arbitrary names or numbers.
 */

import { createHmac, timingSafeEqual } from 'node:crypto';

export const ANNUAL_IMPACT_IMAGE_PATH = '/api/sponsors/annual-impact/image';

export interface AnnualImpactImageParams {
  name: string;
  year: number;
  trees: number;
  co2Kg: number;
  species: number;
  milestones: number;
}

const DEV_SECRET = 'dev-only-annual-impact-secret';
const MAX_NAME_LENGTH = 60;

function signingSecret(): string | null {
  const secret = process.env.ANNUAL_IMPACT_IMAGE_SECRET;
  if (secret) return secret;
  return process.env.NODE_ENV === 'production' ? null : DEV_SECRET;
}

function canonical(params: AnnualImpactImageParams): string {
  return [
    params.name,
    params.year,
    params.trees,
    params.co2Kg,
    params.species,
    params.milestones,
  ].join('|');
}

function sign(params: AnnualImpactImageParams, secret: string): string {
  return createHmac('sha256', secret).update(canonical(params)).digest('base64url');
}

function normalise(params: AnnualImpactImageParams): AnnualImpactImageParams {
  return {
    name: params.name.trim().slice(0, MAX_NAME_LENGTH),
    year: Math.trunc(params.year),
    trees: Math.max(0, Math.trunc(params.trees)),
    co2Kg: Math.max(0, Math.round(params.co2Kg * 10) / 10),
    species: Math.max(0, Math.trunc(params.species)),
    milestones: Math.max(0, Math.trunc(params.milestones)),
  };
}

/**
 * Absolute, signed URL of the sponsor's shareable impact image, or undefined
 * when no signing secret is configured (production without
 * ANNUAL_IMPACT_IMAGE_SECRET).
 */
export function buildAnnualImpactImageUrl(
  siteUrl: string,
  raw: AnnualImpactImageParams
): string | undefined {
  const secret = signingSecret();
  if (!secret) return undefined;
  const params = normalise(raw);
  const query = new URLSearchParams({
    name: params.name,
    year: String(params.year),
    trees: String(params.trees),
    co2: String(params.co2Kg),
    species: String(params.species),
    milestones: String(params.milestones),
    sig: sign(params, secret),
  });
  return `${siteUrl.replace(/\/$/, '')}${ANNUAL_IMPACT_IMAGE_PATH}?${query.toString()}`;
}

export type VerifyResult =
  { ok: true; params: AnnualImpactImageParams } | { ok: false; reason: 'unconfigured' | 'invalid' };

/** Parse and verify the image route's query string. */
export function verifyAnnualImpactImageQuery(search: URLSearchParams): VerifyResult {
  const secret = signingSecret();
  if (!secret) return { ok: false, reason: 'unconfigured' };

  const name = search.get('name');
  const sig = search.get('sig');
  const numbers = ['year', 'trees', 'co2', 'species', 'milestones'].map((key) =>
    Number(search.get(key))
  );
  if (!name || !sig || numbers.some((value) => !Number.isFinite(value))) {
    return { ok: false, reason: 'invalid' };
  }

  const [year, trees, co2Kg, species, milestones] = numbers;
  const params = normalise({ name, year, trees, co2Kg, species, milestones });
  // Reject anything normalisation changed: only exact signed values render.
  if (canonical(params) !== canonical({ name, year, trees, co2Kg, species, milestones })) {
    return { ok: false, reason: 'invalid' };
  }

  const expected = Buffer.from(sign(params, secret));
  const given = Buffer.from(sig);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) {
    return { ok: false, reason: 'invalid' };
  }
  return { ok: true, params };
}
