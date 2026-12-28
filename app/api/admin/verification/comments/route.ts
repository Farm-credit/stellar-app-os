import { NextResponse } from 'next/server';
import { getPool } from '@/lib/db/client';
import { requireAdminApi } from '@/lib/auth/admin';

interface CommentRow {
  id: string;
  project_id: string;
  parent_id: string | null;
  author_display: string;
  content: string;
  created_at: Date;
}

function toComment(row: CommentRow) {
  return {
    id: row.id,
    projectId: row.project_id,
    parentId: row.parent_id,
    author: row.author_display,
    content: row.content,
    createdAt: new Date(row.created_at).toISOString(),
  };
}

export async function GET(): Promise<NextResponse> {
  const unauthorized = await requireAdminApi();
  if (unauthorized) return unauthorized;
  try {
    const { rows } = await getPool().query<CommentRow>(
      `SELECT id, project_id, parent_id, author_display, content, created_at
       FROM admin_verification_comments ORDER BY created_at ASC`,
    );
    return NextResponse.json({ comments: rows.map(toComment) });
  } catch (error) {
    console.error('[admin/verification/comments] query failed:', error);
    return NextResponse.json({ error: 'Failed to load review comments' }, { status: 500 });
  }
}

export async function POST(request: Request): Promise<NextResponse> {
  const unauthorized = await requireAdminApi();
  if (unauthorized) return unauthorized;
  let body: unknown;
  try { body = await request.json(); } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }
  const input = body as { projectId?: unknown; parentId?: unknown; content?: unknown };
  const projectId = typeof input.projectId === 'string' ? input.projectId.trim() : '';
  const content = typeof input.content === 'string' ? input.content.trim() : '';
  const parentId = input.parentId === null || input.parentId === undefined
    ? null
    : typeof input.parentId === 'string' ? input.parentId : '';
  if (!projectId || !content || content.length > 5000 || parentId === '') {
    return NextResponse.json({ error: 'A project, valid parent comment, and 1–5000 character comment are required.' }, { status: 422 });
  }
  try {
    const pool = getPool();
    const project = await pool.query(
      'SELECT 1 FROM planting_waitlist WHERE id::text = $1 LIMIT 1',
      [projectId],
    );
    if (!project.rowCount) {
      return NextResponse.json({ error: 'Waitlist project not found.' }, { status: 404 });
    }
    if (parentId) {
      const parent = await pool.query(
        'SELECT 1 FROM admin_verification_comments WHERE id = $1 AND project_id = $2 LIMIT 1',
        [parentId, projectId],
      );
      if (!parent.rowCount) {
        return NextResponse.json({ error: 'Parent comment not found for this project.' }, { status: 404 });
      }
    }
    const { rows } = await pool.query<CommentRow>(
      `INSERT INTO admin_verification_comments
        (project_id, parent_id, author_id, author_display, content)
       VALUES ($1, $2, 'admin-session', 'Admin Reviewer', $3)
       RETURNING id, project_id, parent_id, author_display, content, created_at`,
      [projectId, parentId, content],
    );
    return NextResponse.json({ comment: toComment(rows[0]) }, { status: 201 });
  } catch (error) {
    console.error('[admin/verification/comments] insert failed:', error);
    return NextResponse.json({ error: 'Failed to save review comment' }, { status: 500 });
  }
}
