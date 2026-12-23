import { NextResponse } from 'next/server';
import { parseOffsetProjectSearchParams, searchOffsetProjects } from '@/lib/offset/project-search';

export const runtime = 'nodejs';

/**
 * GET /api/offset-projects/search
 *
 * Filters: projectType, location, coBenefits (comma-separated, all must match),
 * certificationStandard, minPrice, maxPrice.
 */
export async function GET(request: Request): Promise<NextResponse> {
  let params;
  try {
    params = parseOffsetProjectSearchParams(new URL(request.url).searchParams);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Invalid search parameters';
    return NextResponse.json({ error: message }, { status: 400 });
  }

  const projects = await searchOffsetProjects({ query: () => Promise.reject() }, params);
  return NextResponse.json(
    { projects, total: projects.length },
    { headers: { 'Cache-Control': 'public, max-age=60, stale-while-revalidate=300' } }
  );
}
