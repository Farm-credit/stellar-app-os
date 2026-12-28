import crypto from 'crypto';
import { NextResponse } from 'next/server';
import {
  ALLOWED_EVIDENCE_TYPES,
  MAX_EVIDENCE_BYTES,
} from '@/lib/planter-blacklist/schemas';
import { BlacklistError, EvidenceTooLargeError, UnsupportedEvidenceTypeError } from '@/lib/planter-blacklist/errors';
import { saveAppealEvidence } from '@/lib/planter-blacklist/store';

export const runtime = 'nodejs';

function magicBytesMatch(bytes: Uint8Array, contentType: string): boolean {
  if (contentType === 'application/pdf') {
    return (
      bytes[0] === 0x25 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x44 &&
      bytes[3] === 0x46
    );
  }
  if (contentType === 'image/png') {
    return (
      bytes[0] === 0x89 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x4e &&
      bytes[3] === 0x47
    );
  }
  if (contentType === 'image/jpeg') {
    return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  }
  if (contentType === 'image/webp') {
    return (
      bytes[0] === 0x52 &&
      bytes[1] === 0x49 &&
      bytes[2] === 0x46 &&
      bytes[3] === 0x46 &&
      bytes[8] === 0x57 &&
      bytes[9] === 0x45 &&
      bytes[10] === 0x42 &&
      bytes[11] === 0x50
    );
  }
  return false;
}

export async function POST(request: Request) {
  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return NextResponse.json({ error: 'Invalid multipart request' }, { status: 400 });
  }

  const file = formData.get('file') ?? formData.get('evidence');
  if (!file || !(file instanceof File)) {
    return NextResponse.json({ error: 'An evidence file is required' }, { status: 400 });
  }

  try {
    const contentType = file.type.toLowerCase();
    if (!(ALLOWED_EVIDENCE_TYPES as readonly string[]).includes(contentType)) {
      throw new UnsupportedEvidenceTypeError(contentType || 'unknown');
    }
    if (file.size <= 0 || file.size > MAX_EVIDENCE_BYTES) {
      throw new EvidenceTooLargeError();
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    if (!magicBytesMatch(buffer, contentType)) {
      throw new BlacklistError(
        'INVALID_EVIDENCE_CONTENT',
        'File content does not match its declared type',
        415
      );
    }

    const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
    const evidence = await saveAppealEvidence({
      filename: file.name || `evidence-${Date.now()}`,
      contentType,
      size: buffer.byteLength,
      sha256,
      content: buffer,
    });

    return NextResponse.json({ success: true, evidence }, { status: 201 });
  } catch (error) {
    if (error instanceof BlacklistError) {
      return NextResponse.json(
        { success: false, error: error.message, code: error.code },
        { status: error.status }
      );
    }
    return NextResponse.json(
      { success: false, error: error instanceof Error ? error.message : 'Evidence upload failed' },
      { status: 500 }
    );
  }
}
