# Deployment

> ⚠️ Phase 0 status: local deployment is fully verified (`pnpm dev` runs the
> app + auxiliary jobs worker against local D1/KV/R2/Queues). **No remote
> Cloudflare deployment has been executed** — this sandbox holds no Cloudflare
> credentials. The steps below are the verified-as-configuration path to
> finish; expect to provision resources on first run.

## Prerequisites

- Node 20+, pnpm 10
- Cloudflare account; `cf` CLI 1.1.0 authenticated (`cf login`)
- `ENCRYPTION_KEY` and `SESSION_SECRET` (each ≥ 32 chars, e.g.
  `openssl rand -base64 48`)

## 1. Install and build

```bash
pnpm install
pnpm build        # Astro server build via @astrojs/cloudflare
```

## 2. Provision remote resources

`cloudflare.config.ts` declares the bindings; first `cf deploy` provisions
them (D1 database, KV namespace, R2 bucket, Queue). After provisioning:

- Read the assigned D1 database ID from the dashboard/CLI and put it in the
  jobs worker config (`workers/jobs/config.ts`) so BOTH workers bind the SAME
  database. In development this is done automatically via the fixed dev-mode
  ID; in production the ID must be set explicitly.
- Apply migrations remotely:

  ```bash
  cf d1 migrations apply openseotracker-db --remote --dir src/db/migrations
  ```

  Phase 1 ships two migrations (`0000_confused_hellcat.sql`,
  `0001_melted_baron_zemo.sql`); Phase 2 adds `0002_cultured_shadowcat.sql`
  (keyword research tables); Phase 3 adds `0003_chilly_thunderbolt.sql`
  (rank tracking); Phase 5 adds `0004_stiff_marvex.sql` (site audit). The
  command applies all pending ones.

## 3. Secrets

```bash
# app + jobs worker (both need the same values)
cf secret put SESSION_SECRET
cf secret put ENCRYPTION_KEY

# keyword research provider (optional — research is disabled without them)
cf secret put DATAFORSEO_LOGIN
cf secret put DATAFORSEO_PASSWORD
```

Locally, copy `.dev.vars.example` → `.dev.vars` and fill both keys (plus the
DataForSEO credentials to enable keyword research). The same credentials also
enable rank tracking (Phase 3): scheduled checks run from the jobs worker's
`rank_tracking.dispatch_due` cron task every 15 minutes, so the jobs worker
must be deployed alongside the app for scheduled tracking to work
(Doc/RANK-TRACKING.md §5). The same credentials enable competitor analysis
(Phase 4); its analyses are queue-driven (no new cron), so the same jobs
worker deployment covers them (Doc/COMPETITOR-ANALYSIS.md §9).

## 4. Deploy

```bash
cf deploy                              # main Astro worker (openseotracker)
cf deploy --config workers/jobs/config.ts   # jobs worker (openseotracker-jobs)
```

The jobs worker is a separate deployable: it hosts the queue consumer for
`openseotracker-jobs` and the cron trigger (`jobs.requeue_stale`,
`rank_tracking.dispatch_due`, `site_audit.resume`, `backlink.dispatch_due`,
`ai_visibility.dispatch_due` — every 15 min). It MUST be deployed for jobs to execute; the app worker only
produces messages.

## 5. Verify

```bash
curl https://<your-domain>/api/health
```

Then register an account through the UI and confirm a job round-trip
(POST /api/jobs/example → audit event appears) to validate the queue wiring.

## Environments

| Binding      | Local dev                      | Production                                      |
| ------------ | ------------------------------ | ----------------------------------------------- |
| DB (D1)      | fixed dev ID, `--local` sqlite | `cf deploy`-provisioned ID (set in jobs config) |
| CACHE (KV)   | local simulator                | provisioned namespace                           |
| STORAGE (R2) | local simulator                | provisioned bucket                              |
| JOBS_QUEUE   | auxiliary worker, `devOnly`    | provisioned queue + consumer                    |
| Secrets      | `.dev.vars`                    | `cf secret put`                                 |

## CI suggestion

`pnpm lint && pnpm typecheck && pnpm test && pnpm e2e && pnpm build` on every
PR; deploy steps stay manual until Cloudflare credentials exist in CI secrets.

## Secrets (Phase 8 billing)

Optional — enable only when connecting Stripe (Doc/BILLING.md §6):
`STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` (secrets) and `PLAN_PRICE_IDS`
(JSON var mapping each paid plan to its provider price ids). Checkout and the
portal return a safe `provider_not_configured` error while these are unset;
webhook deliveries without a configured secret are rejected.
