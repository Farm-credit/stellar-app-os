import { NextResponse } from 'next/server';
import { getPool } from '@/lib/db/client';
import { requireAdminApi } from '@/lib/auth/admin';

interface QueueRow {
  id: string;
  tree_id: string;
  species: string | null;
  region: string | null;
  sponsor_name: string | null;
  created_at: Date;
  decision: 'approved' | 'rejected' | null;
  documents: Array<{ id: string; url: string; uploadedAt: string }>;
}

export async function GET(): Promise<NextResponse> {
  const unauthorized = await requireAdminApi();
  if (unauthorized) return unauthorized;
  try {
    const { rows } = await getPool().query<QueueRow>(`
      SELECT w.id::text, w.tree_id::text, COALESCE(t.species_slug, w.species) AS species,
             COALESCE(t.region, w.region) AS region, w.sponsor_name, w.created_at,
             latest.decision,
             COALESCE(docs.items, '[]'::json) AS documents
      FROM planting_waitlist w
      LEFT JOIN trees t ON t.tree_ref = w.tree_id::text AND t.deleted_at IS NULL
      LEFT JOIN LATERAL (
        SELECT va.decision, va.completed_at, va.verifier_address
        FROM verifier_audits va
        WHERE va.tree_id = w.tree_id::text
        ORDER BY va.completed_at DESC, va.created_at DESC
        LIMIT 1
      ) latest ON TRUE
      LEFT JOIN LATERAL (
        SELECT json_agg(json_build_object(
          'id', pu.id::text, 'url', pu.media_url, 'uploadedAt', pu.created_at
        ) ORDER BY pu.created_at DESC) AS items
        FROM progress_updates pu
        WHERE pu.tree_id = t.id AND pu.media_url IS NOT NULL
          AND pu.update_type = 'photo_submitted'
      ) docs ON TRUE
      WHERE w.status = 'waiting' AND latest.decision IS NULL
      ORDER BY w.created_at ASC
    `);
    const projects = rows.map((row) => ({
      id: row.id,
      projectName: row.species ? `${row.species} planting project` : `Tree ${row.tree_id}`,
      applicantName: row.sponsor_name ?? 'Waitlist applicant',
      location: row.region ?? 'Location not provided',
      submittedAt: new Date(row.created_at).toISOString(),
      queueStatus: 'pending' as const,
      flagged: false,
      missingFields: [],
      resubmissionCount: 0,
      documents: (row.documents ?? []).map((document) => ({
        id: document.id,
        name: 'Submitted verification photo',
        url: document.url,
        type: 'image' as const,
        uploadedAt: new Date(document.uploadedAt).toISOString(),
        sizeMb: 0,
      })),
      activeReviewers: [],
      lockOwner: null,
      decisionHistory: [],
    }));
    return NextResponse.json({ projects });
  } catch (error) {
    console.error('[admin/verification] queue query failed:', error);
    return NextResponse.json({ error: 'Failed to load verification queue' }, { status: 500 });
  }
}

export async function POST(request: Request): Promise<NextResponse> {
  const unauthorized = await requireAdminApi();
  if (unauthorized) return unauthorized;
  let body: unknown;
  try { body = await request.json(); } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }
  const input = body as { projectId?: unknown; decision?: unknown; reason?: unknown };
  const projectId = typeof input.projectId === 'string' ? input.projectId.trim() : '';
  const decision = input.decision;
  const reason = typeof input.reason === 'string' ? input.reason.trim() : '';
  if (!projectId || (decision !== 'approved' && decision !== 'rejected') || reason.length < 10 || reason.length > 2000) {
    return NextResponse.json({ error: 'A project, valid decision, and reason of 10–2000 characters are required.' }, { status: 422 });
  }

  const pool = getPool();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query<{ id: string; tree_id: string; created_at: Date }>(
      `SELECT id::text, tree_id::text, created_at FROM planting_waitlist
       WHERE id::text = $1 AND status = 'waiting' FOR UPDATE`,
      [projectId],
    );
    const entry = rows[0];
    if (!entry) {
      await client.query('ROLLBACK');
      return NextResponse.json({ error: 'Pending waitlist entry not found.' }, { status: 404 });
    }
    const existing = await client.query(
      'SELECT 1 FROM verifier_audits WHERE tree_id = $1 ORDER BY completed_at DESC LIMIT 1',
      [entry.tree_id],
    );
    if (existing.rowCount) {
      await client.query('ROLLBACK');
      return NextResponse.json({ error: 'This tree already has a verification decision.' }, { status: 409 });
    }
    const completedAt = new Date();
    await client.query(
      `INSERT INTO verifier_audits
        (tree_id, verifier_address, assigned_at, completed_at, decision)
       VALUES ($1, 'admin-session', $2, $3, $4)`,
      [entry.tree_id, entry.created_at, completedAt, decision],
    );
    await client.query(
      `INSERT INTO admin_override_audit
        (admin_id, admin_display, entity_type, entity_id, action, reason, before_state, after_state, metadata)
       VALUES ('admin-session', 'Admin Reviewer', 'tree', $1, 'status_override', $2,
               $3::jsonb, $4::jsonb, $5::jsonb)`,
      [
        entry.tree_id,
        reason,
        JSON.stringify({ verification: 'pending' }),
        JSON.stringify({ verification: decision }),
        JSON.stringify({ source: 'admin_verification_queue', waitlist_id: projectId }),
      ],
    );
    await client.query('COMMIT');
    return NextResponse.json({ success: true, decision, decidedAt: completedAt.toISOString() });
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('[admin/verification] decision failed:', error);
    return NextResponse.json({ error: 'Failed to persist verification decision' }, { status: 500 });
  } finally {
    client.release();
  }
}
