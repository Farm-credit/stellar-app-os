/**
 * GET /api/carbon/methodologies
 *
 * Lists carbon calculation methodologies from the methodology library.
 *
 * Query params (all optional):
 *   category  reforestation | soil_sequestration | renewable_energy |
 *             methane_reduction | energy_efficiency
 *   standard  issuing programme, e.g. "Verra VCS", "CDM" (case-insensitive)
 *   region    region code or name the methodology is compatible with
 *             (repeatable or comma-separated, e.g. ?region=BR&region=KE)
 *   species   tree species the methodology supports
 *             (repeatable or comma-separated, e.g. ?species=mangrove)
 *   q         search across code, name and description
 *   limit     page size, 1-100 (default 20)
 *   offset    rows to skip (default 0)
 *
 * Responses:
 *   200  { methodologies, totalCount, limit, offset }
 *   400  { error, details }   invalid query parameters
 *   500  { error }
 */

import { NextResponse } from 'next/server';
import { z } from 'zod';
import {
  listMethodologies,
  listMethodologiesQuerySchema,
} from '@/backend/src/services/carbonMethodologies';
import logger from '@/lib/logger';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Multi-value facet params accept either repeated keys (?region=BR&region=KE)
 * or a single comma-separated value (?region=BR,KE). Values are trimmed,
 * de-duplicated and empty entries dropped.
 */
const facetListSchema = z
  .union([z.string(), z.array(z.string())])
  .optional()
  .transform((value) => {
    if (value === undefined) return undefined;
    const parts = (Array.isArray(value) ? value : [value])
      .flatMap((entry) => entry.split(','))
      .map((entry) => entry.trim())
      .filter((entry) => entry.length > 0);
    const unique = Array.from(new Set(parts));
    return unique.length > 0 ? unique : undefined;
  });

const marketplaceMethodologiesQuerySchema = listMethodologiesQuerySchema.extend({
  region: facetListSchema,
  species: facetListSchema,
});

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const raw: Record<string, string | string[]> = {};
  for (const [key, value] of searchParams.entries()) {
    if (value === '') continue;
    if (key === 'region' || key === 'species') {
      const existing = raw[key];
      if (existing === undefined) {
        raw[key] = [value];
      } else if (Array.isArray(existing)) {
        existing.push(value);
      } else {
        raw[key] = [existing, value];
      }
    } else {
      raw[key] = value;
    }
  }

  const parsed = marketplaceMethodologiesQuerySchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: 'Invalid query parameters',
        details: parsed.error.issues.map((i) => ({ field: i.path.join('.'), message: i.message })),
      },
      { status: 400 }
    );
  }

  try {
    return NextResponse.json(await listMethodologies(parsed.data));
  } catch (err) {
    logger.error('[carbon-methodologies] list failed', { err });
    return NextResponse.json({ error: 'Failed to fetch methodologies' }, { status: 500 });
  }
}
