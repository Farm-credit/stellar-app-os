# Recurring tree sponsorships (#1632)

Checkout supports one-time, monthly and annual sponsorship. Recurring
plans fund one tree per successfully paid billing period. These plans
use Stripe-hosted checkout with server-configured USD recurring prices;
the browser never supplies the charge amount. Anonymous and gift
donations remain on the one-time flow.

## Configuration

Apply migration 041 after the existing tree registry migration.
Configure STRIPE_SECRET_KEY, STRIPE_TREE_MONTHLY_PRICE_ID,
STRIPE_TREE_ANNUAL_PRICE_ID, STRIPE_RECURRING_TREE_WEBHOOK_SECRET,
RECURRING_TREE_APP_ORIGIN (trusted HTTPS origin without a trailing slash),
and a non-default JWT_SECRET. Both prices must be active USD recurring
prices with an interval count of one. Configure a dedicated Stripe webhook
for invoice.paid at /api/webhooks/recurring-tree using the SDK-compatible
invoice schema. Test with Stripe test mode before production.

The feature uses the existing Freighter nonce/signature login. Tokens
are held only in component memory. The new API resolves wallet identity
from a verified access token, not a submitted wallet address. The legacy
subscription APIs and records are not migrated or used by this feature.

## Billing and fulfillment

Paid initial/renewal invoices insert one durable funded-tree entitlement.
Unique invoice and plan/period constraints make replay idempotent. Zero
payments, prorations and unrelated prices do not fund new trees. Stripe
is the source of truth for pause/resume/cancellation. Pausing voids future
invoices until resumed; cancellation stops future billing. Previously
funded entitlements remain visible in My Forest.

**Fulfillment boundary:** this change does not manufacture a planted
tree, GPS position, blockchain token or escrow payment. A funded entry
has a nullable tree_ref foreign key and displays "awaiting tree allocation"
until the planting system links a real tree. The existing repository has
no verified automatic planting allocation flow connected to these paid
entries. A production fulfillment worker and real-tree detail integration
are still needed; the UI explicitly distinguishes funded from allocated
trees. Billing configuration, webhook replay, and real payment/planting
integration must be verified before enabling live payments.

## Tests

```sh
pnpm exec vitest run lib/recurring-tree/service.test.ts app/api/recurring-tree/route.test.ts
pnpm typecheck
```

Use Stripe test mode to verify monthly/yearly checkout, first payment,
renewal, webhook replay, cancellation, pause/resume and retained history.
No live charges or production credentials are required for development.
