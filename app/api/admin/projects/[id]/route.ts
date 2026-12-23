import { NextResponse } from 'next/server';
import { isAdminRequest } from '@/lib/auth/admin';
import {
  adminProjectPatchSchema,
  getAdminProjectById,
  updateAdminProject,
} from '@/lib/admin/projects';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface RouteContext {
  params: Promise<{ id: string }>;
}

/**
 * GET /api/admin/projects/[id]
 *
 * Returns a single admin project with live milestones, activity logs, and indexer state.
 */
export async function GET(_request: Request, context: RouteContext): Promise<NextResponse> {
  const isAdmin = await isAdminRequest();
  if (!isAdmin) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const { id } = await context.params;
    const project = await getAdminProjectById(id);
    if (!project) {
      return NextResponse.json({ error: 'Project not found' }, { status: 404 });
    }

    return NextResponse.json({ project });
  } catch (error) {
    console.error('[api/admin/projects/[id]] GET failed:', error);
    return NextResponse.json({ error: 'Failed to load project' }, { status: 500 });
  }
}

/**
 * PATCH /api/admin/projects/[id]
 *
 * Persists project approval, revision requests, reward pool allocations,
 * lifecycle updates, and editable metadata fields.
 */
export async function PATCH(request: Request, context: RouteContext): Promise<NextResponse> {
  const isAdmin = await isAdminRequest();
  if (!isAdmin) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const parsed = adminProjectPatchSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: 'Invalid project update payload',
        details: parsed.error.flatten().fieldErrors,
      },
      { status: 400 }
    );
  }

  try {
    const { id } = await context.params;
    const updated = await updateAdminProject(id, parsed.data);
    if (!updated) {
      return NextResponse.json({ error: 'Project not found' }, { status: 404 });
    }

    return NextResponse.json({
      project: updated,
      message: 'Project updated successfully.',
    });
  } catch (error) {
    console.error('[api/admin/projects/[id]] PATCH failed:', error);
    return NextResponse.json({ error: 'Failed to update project' }, { status: 500 });
  }
}
