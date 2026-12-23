import { NextResponse } from 'next/server';
import { isAdminRequest } from '@/lib/auth/admin';
import { listAdminProjects } from '@/lib/admin/projects';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * GET /api/admin/projects
 *
 * Returns live admin project records with milestone and indexer summaries.
 */
export async function GET(request: Request): Promise<NextResponse> {
  const isAdmin = await isAdminRequest();
  if (!isAdmin) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const { searchParams } = new URL(request.url);
    const projects = await listAdminProjects({
      search: searchParams.get('search') ?? undefined,
      lifecycleStatus: searchParams.get('lifecycleStatus') ?? undefined,
      projectType: searchParams.get('projectType') ?? undefined,
      riskRating: searchParams.get('riskRating') ?? undefined,
    });

    return NextResponse.json({ projects, total: projects.length });
  } catch (error) {
    console.error('[api/admin/projects] GET failed:', error);
    return NextResponse.json(
      { error: 'Failed to load admin projects from database' },
      { status: 500 }
    );
  }
}
