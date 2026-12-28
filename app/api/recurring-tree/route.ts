import { NextResponse } from 'next/server';
import { verifiedWallet } from '@/lib/recurring-tree/auth';
import { startCheckout, listForest, managePlan } from '@/lib/recurring-tree/service';
import { isCadence } from '@/lib/recurring-tree/types';

export const runtime = 'nodejs';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const headers = { 'Cache-Control': 'no-store' };

export async function GET(request: Request) {
  const wallet = await verifiedWallet(request);
  if (!wallet) return NextResponse.json({ error: 'Verify your wallet first' }, { status: 401, headers });
  try {
    return NextResponse.json(await listForest(wallet), { headers });
  } catch {
    return NextResponse.json({ error: 'Unable to load recurring sponsorships' }, { status: 503, headers });
  }
}

export async function POST(request: Request) {
  const wallet = await verifiedWallet(request);
  if (!wallet) return NextResponse.json({ error: 'Verify your wallet first' }, { status: 401, headers });
  const body = await request.json().catch(() => null);
  if (!body || !isCadence(body.cadence) || typeof body.requestId !== 'string' || !UUID.test(body.requestId)) {
    return NextResponse.json({ error: 'Invalid plan or checkout request' }, { status: 400, headers });
  }
  try {
    const url = await startCheckout(wallet, body.cadence, body.requestId);
    return NextResponse.json({ url }, { headers });
  } catch {
    return NextResponse.json({ error: 'Unable to start checkout. Please retry or contact support.' }, { status: 503, headers });
  }
}

export async function PATCH(request: Request) {
  const wallet = await verifiedWallet(request);
  if (!wallet) return NextResponse.json({ error: 'Verify your wallet first' }, { status: 401, headers });
  const body = await request.json().catch(() => null);
  if (!body || typeof body.id !== 'string' || !UUID.test(body.id) ||
      (body.action !== 'pause' && body.action !== 'resume' && body.action !== 'cancel')) {
    return NextResponse.json({ error: 'Invalid subscription action' }, { status: 400, headers });
  }
  try {
    const found = await managePlan(wallet, body.id, body.action);
    return found ? NextResponse.json({ success: true }, { headers }) :
      NextResponse.json({ error: 'Plan not found' }, { status: 404, headers });
  } catch {
    return NextResponse.json({ error: 'Billing change failed; refresh before retrying' }, { status: 503, headers });
  }
}
