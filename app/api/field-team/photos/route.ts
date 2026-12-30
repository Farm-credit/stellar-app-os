import { NextResponse } from 'next/server';
import sharp from 'sharp';
import { verifiedWallet } from '@/lib/recurring-tree/auth';
import { getPool } from '@/lib/db/client';
import { uploadImageToS3, getSignedPrivateUrl } from '@/lib/aws/s3';
import { photoDimensionsError, photoFileError } from '@/lib/field-photos/validation';

export const runtime = 'nodejs';

export async function POST(request: Request) {
  const wallet = await verifiedWallet(request);
  if (!wallet)
    return NextResponse.json({ error: 'Verify your field-team wallet.' }, { status: 401 });
  const form = await request.formData().catch(() => null);
  const id = form?.get('id');
  const tree = form?.get('tree');
  const tag = form?.get('tag');
  const file = form?.get('photo');
  if (
    typeof id !== 'string' ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id) ||
    typeof tree !== 'string' ||
    !tree.trim() ||
    tree.length > 100 ||
    typeof tag !== 'string' ||
    !tag.trim() ||
    tag.length > 100 ||
    !(file instanceof File)
  ) {
    return NextResponse.json({ error: 'Invalid submission.' }, { status: 400 });
  }
  const fileError = photoFileError(file);
  if (fileError) return NextResponse.json({ error: fileError }, { status: 400 });
  const rawLat = form?.get('latitude');
  const rawLon = form?.get('longitude');
  const lat = typeof rawLat === 'string' && rawLat.trim() ? Number(rawLat) : null;
  const lon = typeof rawLon === 'string' && rawLon.trim() ? Number(rawLon) : null;
  if (
    (lat === null) !== (lon === null) ||
    (lat !== null && (!Number.isFinite(lat) || Math.abs(lat) > 90)) ||
    (lon !== null && (!Number.isFinite(lon) || Math.abs(lon) > 180))
  ) {
    return NextResponse.json({ error: 'Invalid coordinates.' }, { status: 400 });
  }

  try {
    const client = await getPool().connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [id]);
      const assigned = await client.query<{ id: number }>(
        `SELECT t.id FROM trees t JOIN planters p ON p.id = t.planter_id
         WHERE t.tree_ref = $1 AND p.stellar_address = $2 AND p.kyc_status = 'verified'
          AND t.deleted_at IS NULL AND p.deleted_at IS NULL`,
        [tree, wallet]
      );
      if (!assigned.rows.length) {
        await client.query('ROLLBACK');
        return NextResponse.json(
          { error: 'Tree is not assigned to your verified field account.' },
          { status: 403 }
        );
      }
      const previous = await client.query<{ tree_id: number; planter_wallet: string }>(
        'SELECT tree_id, planter_wallet FROM field_tree_photos WHERE id = $1',
        [id]
      );
      if (previous.rows.length) {
        await client.query('COMMIT');
        const existing = previous.rows[0];
        return existing.tree_id === assigned.rows[0].id && existing.planter_wallet === wallet
          ? NextResponse.json({ id, synced: true })
          : NextResponse.json({ error: 'Submission ID already used' }, { status: 409 });
      }
      let sanitized: Buffer;
      try {
        const image = sharp(Buffer.from(await file.arrayBuffer()), {
          limitInputPixels: 40_000_000,
        });
        const metadata = await image.metadata();
        const expectedFormat = file.type === 'image/jpeg' ? 'jpeg' : file.type.slice(6);
        if (
          metadata.format !== expectedFormat ||
          photoDimensionsError(metadata.width ?? 0, metadata.height ?? 0)
        )
          throw new Error('Invalid format or dimensions');
        const stats = await image.stats();
        if (stats.entropy < 1) throw new Error('Photo lacks sufficient image detail');
        sanitized = await image
          .rotate()
          .resize({ width: 2000, height: 2000, fit: 'inside', withoutEnlargement: true })
          .jpeg({ quality: 85 })
          .toBuffer();
      } catch {
        await client.query('ROLLBACK');
        return NextResponse.json(
          {
            error:
              'Photo quality check failed. Use a clear, detailed image of at least 640 × 640 pixels.',
          },
          { status: 422 }
        );
      }
      const key = await uploadImageToS3(wallet, sanitized, 'image/jpeg', id);
      await client.query(
        `INSERT INTO field_tree_photos (id, tree_id, planter_wallet, photo_key, tag, latitude, longitude)
        VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          id,
          assigned.rows[0].id,
          wallet,
          key,
          tag.trim(),
          lat === null ? null : Math.round(lat * 100) / 100,
          lon === null ? null : Math.round(lon * 100) / 100,
        ]
      );
      await client.query('COMMIT');
      return NextResponse.json({ id, synced: true }, { status: 201 });
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  } catch (error) {
    console.error('[field-team/photos] synchronization failed', error);
    return NextResponse.json(
      { error: 'Unable to synchronize. Retry when connected.' },
      { status: 503 }
    );
  }
}

export async function GET(request: Request) {
  const wallet = await verifiedWallet(request);
  if (!wallet) return NextResponse.json({ error: 'Verify your sponsor wallet.' }, { status: 401 });
  try {
    const { rows } = await getPool().query<{
      id: string;
      tree: string;
      tag: string;
      capturedAt: string;
      photo_key: string;
    }>(
      `SELECT f.id, t.tree_ref AS tree, f.tag, f.captured_at AS "capturedAt", f.photo_key
       FROM field_tree_photos f JOIN trees t ON t.id = f.tree_id
       WHERE t.sponsor_wallet = $1 AND t.deleted_at IS NULL ORDER BY f.captured_at DESC LIMIT 100`,
      [wallet]
    );
    const photos = await Promise.all(
      rows.map(async ({ photo_key, ...row }) => ({
        ...row,
        url: await getSignedPrivateUrl(photo_key, 120),
      }))
    );
    return NextResponse.json({ photos }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch {
    return NextResponse.json({ error: 'Unable to load field photos.' }, { status: 503 });
  }
}
