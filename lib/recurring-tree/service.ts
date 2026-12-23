import Stripe from 'stripe';
import { getPool } from '@/lib/db/client';
import type { Cadence, PlanAction, RecurringForest, RecurringPlan, FundedTree } from './types';

const SOURCE = 'recurring-tree-v1';

export function stripeClient() {
  if (!process.env.STRIPE_SECRET_KEY) throw new Error('Stripe is not configured');
  return new Stripe(process.env.STRIPE_SECRET_KEY);
}

interface PlanRow {
  id: string;
  wallet: string;
  cadence: Cadence;
  stripe_price_id: string;
  stripe_checkout_id: string | null;
  stripe_subscription_id: string | null;
}

function priceId(cadence: Cadence) {
  const price = cadence === 'month'
    ? process.env.STRIPE_TREE_MONTHLY_PRICE_ID
    : process.env.STRIPE_TREE_ANNUAL_PRICE_ID;
  if (!price) throw new Error('The selected plan is not configured');
  return price;
}

export async function startCheckout(wallet: string, cadence: Cadence, requestId: string) {
  const stripe = stripeClient();
  const price = await stripe.prices.retrieve(priceId(cadence));
  if (!price.active || price.currency !== 'usd' || !price.unit_amount ||
      price.recurring?.interval !== cadence || price.recurring.interval_count !== 1) {
    throw new Error('Invalid tree plan configuration');
  }
  const origin = process.env.RECURRING_TREE_APP_ORIGIN;
  if (!origin || new URL(origin).origin !== origin || !origin.startsWith('https://')) {
    throw new Error('Checkout origin is not configured');
  }
  const pool = getPool();
  // A stable request UUID makes retries safe. The existing row must belong
  // to the verified wallet and the same price/cadence.
  await pool.query(
    `INSERT INTO recurring_tree_plans (id, wallet, cadence, stripe_price_id)
     VALUES ($1, $2, $3, $4) ON CONFLICT (id) DO NOTHING`,
    [requestId, wallet, cadence, price.id]
  );
  const result = await pool.query<PlanRow>(
    'SELECT * FROM recurring_tree_plans WHERE id = $1 AND wallet = $2',
    [requestId, wallet]
  );
  const plan = result.rows[0];
  if (!plan || plan.cadence !== cadence || plan.stripe_price_id !== price.id) {
    throw new Error('Checkout request conflicts with an existing plan');
  }
  if (plan.stripe_checkout_id) {
    const existing = await stripe.checkout.sessions.retrieve(plan.stripe_checkout_id);
    if (existing.status === 'open' && existing.url) return existing.url;
    throw new Error('Checkout is no longer open; start a new request');
  }
  const metadata = { source: SOURCE, plan_id: plan.id };
  const session = await stripe.checkout.sessions.create({
    mode: 'subscription',
    line_items: [{ price: price.id, quantity: 1 }],
    subscription_data: { metadata },
    metadata,
    success_url: `${origin}/dashboard/trees`,
    cancel_url: `${origin}/donate/payment`,
  }, { idempotencyKey: `recurring-tree:${plan.id}` });
  await pool.query(
    'UPDATE recurring_tree_plans SET stripe_checkout_id = $2 WHERE id = $1',
    [plan.id, session.id]
  );
  if (!session.url) throw new Error('Checkout URL unavailable');
  return session.url;
}

/** Read live Stripe state rather than trusting a local status that can drift. */
export async function listForest(wallet: string): Promise<RecurringForest> {
  const pool = getPool();
  const result = await pool.query<PlanRow>(
    'SELECT * FROM recurring_tree_plans WHERE wallet = $1 AND stripe_subscription_id IS NOT NULL ORDER BY created_at DESC',
    [wallet]
  );
  const funded = await pool.query<FundedTree>(
    `SELECT f.id::text, p.cadence, f.paid_at, f.tree_ref
     FROM recurring_tree_funding f JOIN recurring_tree_plans p ON p.id = f.plan_id
     WHERE p.wallet = $1 ORDER BY f.paid_at DESC, f.id DESC`,
    [wallet]
  );
  const plans: RecurringPlan[] = [];
  if (result.rows.length) {
    const stripe = stripeClient();
    for (const plan of result.rows) {
      if (!plan.stripe_subscription_id) continue;
      const subscription = await stripe.subscriptions.retrieve(plan.stripe_subscription_id);
      plans.push({ id: plan.id, cadence: plan.cadence, status: subscription.status,
        paused: Boolean(subscription.pause_collection) });
    }
  }
  return { plans, trees: funded.rows };
}

export async function managePlan(wallet: string, id: string, action: PlanAction) {
  const result = await getPool().query<PlanRow>(
    'SELECT * FROM recurring_tree_plans WHERE id = $1 AND wallet = $2',
    [id, wallet]
  );
  const subscriptionId = result.rows[0]?.stripe_subscription_id;
  if (!subscriptionId) return false;
  const stripe = stripeClient();
  const current = await stripe.subscriptions.retrieve(subscriptionId);
  if (action === 'cancel') {
    if (current.status !== 'canceled') await stripe.subscriptions.cancel(subscriptionId);
  } else {
    if (current.status !== 'active' && current.status !== 'trialing') {
      throw new Error('Only active subscriptions can be paused or resumed');
    }
    await stripe.subscriptions.update(subscriptionId, {
      pause_collection: action === 'pause' ? { behavior: 'void' } : '',
    });
  }
  return true;
}

type InvoiceLine = {
  period: { start: number; end: number };
  quantity: number | null;
  pricing?: { price_details?: { price: string | { id: string } } };
};

/** Only positive, paid initial/renewal invoices for the configured plan
 * create an entitlement; proration, manual and zero-cost invoices do not. */
export function paidCycle(invoice: Stripe.Invoice, price: string) {
  if (invoice.status !== 'paid' || invoice.amount_paid <= 0 ||
      !['subscription_create', 'subscription_cycle'].includes(invoice.billing_reason ?? '')) return null;
  const lines = invoice.lines.data as unknown as InvoiceLine[];
  const match = lines.find((line) => {
    const value = line.pricing?.price_details?.price;
    return (typeof value === 'string' ? value : value?.id) === price && line.quantity === 1;
  });
  if (!match || match.period.end <= match.period.start) return null;
  return { start: new Date(match.period.start * 1000), end: new Date(match.period.end * 1000) };
}

export async function recordPaidInvoice(invoice: Stripe.Invoice) {
  const parent = invoice.parent?.subscription_details;
  const subscription = parent?.subscription;
  const subscriptionId = typeof subscription === 'string' ? subscription : subscription?.id;
  if (!subscriptionId || !invoice.id) return;
  const stripe = stripeClient();
  const remote = await stripe.subscriptions.retrieve(subscriptionId);
  if (remote.metadata.source !== SOURCE || !remote.metadata.plan_id) return;
  const pool = getPool();
  const db = await pool.connect();
  try {
    await db.query('BEGIN');
    const found = await db.query<PlanRow>(
      'SELECT * FROM recurring_tree_plans WHERE id = $1 FOR UPDATE',
      [remote.metadata.plan_id]
    );
    const plan = found.rows[0];
    if (!plan || (plan.stripe_subscription_id && plan.stripe_subscription_id !== subscriptionId)) {
      throw new Error('Unrecognized subscription');
    }
    const cycle = paidCycle(invoice, plan.stripe_price_id);
    if (cycle) {
      await db.query(
        'UPDATE recurring_tree_plans SET stripe_subscription_id = $2 WHERE id = $1',
        [plan.id, subscriptionId]
      );
      await db.query(
        `INSERT INTO recurring_tree_funding (plan_id, stripe_invoice_id, period_start, period_end, paid_at)
         VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING`,
        [plan.id, invoice.id, cycle.start, cycle.end, new Date((invoice.status_transitions.paid_at ?? invoice.created) * 1000)]
      );
    }
    await db.query('COMMIT');
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  } finally {
    db.release();
  }
}
