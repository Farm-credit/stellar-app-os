import { NextResponse } from 'next/server';
import { recordPaidInvoice, stripeClient } from '@/lib/recurring-tree/service';

export const runtime = 'nodejs';

export async function POST(request: Request) {
  const secret = process.env.STRIPE_RECURRING_TREE_WEBHOOK_SECRET;
  if (!secret || !process.env.STRIPE_SECRET_KEY) {
    return NextResponse.json({ error: 'Webhook not configured' }, { status: 503 });
  }
  const signature = request.headers.get('stripe-signature');
  if (!signature) return NextResponse.json({ error: 'Missing signature' }, { status: 400 });
  const stripe = stripeClient();
  const body = await request.text();
  let event;
  try {
    event = stripe.webhooks.constructEvent(body, signature, secret);
  } catch {
    return NextResponse.json({ error: 'Invalid signature' }, { status: 400 });
  }
  try {
    if (event.type === 'invoice.paid') await recordPaidInvoice(event.data.object);
    return NextResponse.json({ received: true });
  } catch (error) {
    console.error('[recurring-tree] Failed to process paid invoice', error);
    return NextResponse.json({ error: 'Invoice processing failed' }, { status: 500 });
  }
}
