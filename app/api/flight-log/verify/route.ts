import { NextResponse } from 'next/server';
import { Keypair } from '@stellar/stellar-sdk';
import { FlightLogParseError, parseFlightLog } from '@/lib/geo/flightLogParser';
import { submitPerimeterProofToContract } from '@/lib/stellar/locationProof';
import type { NetworkType } from '@/lib/types/wallet';

export const runtime = 'nodejs';

interface VerifyFlightLogRequest {
  content: string;
  fileName?: string;
  farmerId: string;
  signature: string;
  nonce: number;
  zoneId: number;
  contractId: string;
  network: NetworkType;
}

function signedPayload(input: VerifyFlightLogRequest, commitment: string): string {
  return [
    'FARM-CREDIT-FLIGHT-LOG-PERIMETER-V1',
    input.farmerId,
    input.contractId,
    input.network,
    String(input.zoneId),
    String(input.nonce),
    commitment,
  ].join(':');
}

export async function POST(request: Request) {
  try {
    const input = (await request.json()) as VerifyFlightLogRequest;
    if (
      !input || typeof input.content !== 'string' ||
      typeof input.farmerId !== 'string' || typeof input.signature !== 'string' ||
      typeof input.contractId !== 'string' || input.contractId.trim().length === 0 ||
      input.farmerId.trim().length === 0 || input.signature.trim().length === 0 ||
      !Number.isSafeInteger(input.nonce) || input.nonce < 0 ||
      !Number.isInteger(input.zoneId) || input.zoneId < 0 || input.zoneId > 0xffffffff ||
      !['testnet', 'mainnet'].includes(input.network)
    ) {
      return NextResponse.json({ error: 'Invalid flight-log verification request' }, { status: 400 });
    }

    const parsed = parseFlightLog(input.content, {
      fileName: input.fileName,
      maxBytes: 10 * 1024 * 1024,
    });

    // One contract call represents one closed perimeter. Refuse to silently
    // anchor only one of several separate polygons.
    if (parsed.boundaries.length > 1) {
      return NextResponse.json(
        { error: 'Upload contains multiple polygons; submit one plot perimeter at a time.' },
        { status: 422 }
      );
    }
    const boundary = parsed.boundaries[0] ?? parsed.derivedBoundary;
    if (!boundary) {
      return NextResponse.json(
        { error: 'No closed perimeter could be derived from this flight log.' },
        { status: 422 }
      );
    }
    if (boundary.innerRings.length > 0) {
      return NextResponse.json(
        { error: 'Perimeters with interior holes are not supported by the on-chain zone verifier.' },
        { status: 422 }
      );
    }
    if (boundary.outerRing.length > 65) {
      return NextResponse.json(
        { error: 'Perimeter exceeds the 64-vertex on-chain limit.' },
        { status: 422 }
      );
    }

    const payload = signedPayload(input, parsed.perimeterCommitmentHash);
    let signature: Buffer;
    try {
      signature = Buffer.from(input.signature, 'base64');
      if (signature.length !== 64 || !Keypair.fromPublicKey(input.farmerId).verify(
        Buffer.from(payload, 'utf8'),
        signature
      )) {
        return NextResponse.json({ error: 'Invalid farmer authorization signature' }, { status: 401 });
      }
    } catch {
      return NextResponse.json({ error: 'Invalid farmer authorization signature' }, { status: 401 });
    }

    const transactionHash = await submitPerimeterProofToContract(
      parsed.perimeterCommitmentHash,
      boundary.outerRing,
      input.farmerId,
      input.nonce,
      input.zoneId,
      input.contractId,
      input.network
    );

    return NextResponse.json({
      transactionHash,
      commitment: parsed.perimeterCommitmentHash,
      zoneId: input.zoneId,
      farmerId: input.farmerId,
      boundaryVertices: boundary.outerRing.length - 1,
      network: input.network,
    }, { status: 201 });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Flight-log verification failed';
    return NextResponse.json(
      { error: message },
      { status: error instanceof FlightLogParseError ? 400 : 500 }
    );
  }
}
