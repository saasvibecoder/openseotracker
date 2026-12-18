# Billing & Subscriptions (Phase 8)

Commercial billing built on **Stripe Billing** behind a provider abstraction
(`BillingProvider`, `src/server/billing/stripe.ts`). Hosted Checkout and the
Stripe customer portal are used exclusively — card data never touches this
application, and no payment secrets are stored in D1.

> **Live Stripe verification is blocked in this environment** (no Stripe
> account or credentials). All provider paths are covered by signed-fixture
> tests; production enablement requires the manual configuration in §6.

## 1. Architecture

```
React Billing dashboard (/dashboard/billing)
        │  apiFetch
        ▼
Astro API (/api/billing/*)
        │
   BillingService ──► BillingProvider (Stripe REST adapter, no SDK)
        │                    │
        ▼                    ▼
 subscription lifecycle   Hosted Checkout / Portal
        │
 POST /api/billing/webhooks/stripe  (signature-verified, auth: none)
```

- Centralized plan catalog: `src/server/billing/plans.ts` — Free / Starter /
  Professional / Agency with all numerical limits in one place. The catalog is
  mirrored into `subscription_plans` by `BillingService.ensureSeeded()` so
  subscriptions have a stable FK target; the in-code catalog stays
  authoritative for limits.
- State machine: `active | trialing | past_due | canceled | grace | expired`.
  A `past_due`/`canceled` subscription keeps full functionality for a
  configurable grace window (`GRACE_PERIOD_DAYS = 7` in plans.ts), then counts
  as expired and falls back to Free entitlements. Customer data is never
  deleted on expiry.
- A paid subscription supersedes the default Free one
  (`supersedeOthers`); superseded rows remain as history.

## 2. Webhook processing

`POST /api/billing/webhooks/stripe` (registered `auth: 'none'` — the
signature is the credential):

1. The **raw request body** is verified against the `Stripe-Signature`
   header (HMAC-SHA-256 over `t.payload`, Web Crypto, constant-time compare).
2. Timestamps older than 5 minutes are rejected (replay protection).
3. The event id is persisted in `billing_events` (unique per
   `(provider, provider_event_id)`) **before** any state change — duplicate
   deliveries return `duplicate` without re-processing.
4. Handled events: `customer.subscription.*` (status/period/cancel updates),
   `checkout.session.completed`, `invoice.payment_failed` (marks `past_due`
   and records the invoice), `invoice.paid`.
5. Unknown events are stored and ignored; failures mark the row `failed` so a
   provider retry re-processes it.

The frontend can never set billing status: only verified webhook state and the
provider determine subscriptions.

## 3. API

| Endpoint                            | Auth      | Purpose                                             |
| ----------------------------------- | --------- | --------------------------------------------------- |
| `GET /api/billing/plans`            | member+   | Plan catalog                                        |
| `GET /api/billing/subscription`     | member+   | Current subscription (creates Free on first access) |
| `POST /api/billing/checkout`        | admin     | Create a hosted Checkout session                    |
| `POST /api/billing/portal`          | admin     | Create a customer-portal session                    |
| `GET /api/billing/invoices`         | member+   | Billing history                                     |
| `POST /api/billing/webhooks/stripe` | signature | Provider webhooks                                   |
| `GET /api/usage`                    | member+   | Usage overview (see Doc/USAGE-TRACKING.md)          |
| `GET /api/admin/jobs/metrics`       | admin     | Job-queue metrics                                   |

Errors: `quota_exceeded` (HTTP 402) when a hard limit is hit;
`provider_not_configured` (HTTP 503) when Stripe is not configured.

## 4. Database

Migration `0008_phase8_billing_usage.sql`: `subscription_plans`,
`subscriptions`, `billing_customers`, `invoices`, `billing_events`,
`usage_counters`, `usage_reservations` (see Doc/DATABASE.md §Phase 8).

## 5. Tests

`tests/integration/billing.test.ts` (10 tests): catalog seeding, default Free
subscription, viewer/cross-org denials, provider-not-configured checkout,
webhook activation + duplicate idempotency, signature rejection (missing /
tampered / stale), past_due → grace entitlements, atomic reserve/commit/
release, concurrent hard-limit enforcement, org isolation, warning
thresholds, count-limit enforcement.

## 6. Production enablement (manual)

1. Create Stripe products/prices for starter, professional, agency (monthly +
   yearly).
2. Set secrets: `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`.
3. Set var `PLAN_PRICE_IDS`:
   `{"starter":{"monthly":"price_…","yearly":"price_…"}, …}`.
4. Register the webhook endpoint `https://<domain>/api/billing/webhooks/stripe`
   for the events in §2.

Refunds and payment-method changes are handled through the Stripe customer
portal; no refund logic is implemented server-side.
