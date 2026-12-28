import { NextResponse } from 'next/server';
import { isAdminRequest } from '@/lib/auth/admin';
import { getAppealEvidenceById } from '@/lib/planter-blacklist/store';

export const runtime = 'nodejs';

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ evidenceId: string }> }
) {
  const isAdmin = await isAdminRequest();
  if (!isAdmin) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { evidenceId } = await params;
  const record = await getAppealEvidenceById(evidenceId);
  if (!record) {
    return NextResponse.json({ error: 'Evidence not found' }, { status: 404 });
  }

  const safeName = record.filename.replace(/[^a-zA-Z0-9._-]/g, '_');
  return new NextResponse(new Blob([new Uint8Array(record.content)]), {
    status: 200,
    headers: {
      'Content-Type': record.contentType,
      'Content-Length': String(record.content.byteLength),
      'Content-Disposition': `attachment; filename="${safeName}"`,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
