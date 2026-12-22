# Deployment

> Status: local deployment is fully verified (`pnpm dev` runs the app +
> auxiliary jobs worker against local D1/KV/R2/Queues). Remote deployment is
> performed from a machine with Cloudflare credentials (the sandbox holds
> none); the jobs worker standalone build is verified via `cf deploy
--dry-run`. Commands below target `cf` CLI 1.1.x (the repo's pinned
> devDependency — run it as `pnpm exec cf …`, never bare `npx cf`, which can
> resolve a different package).

## Prerequisites

- Node 20+, pnpm 10
- Cloudflare account; authenticate once with `pnpm exec cf login`
- `ENCRYPTION_KEY` and `SESSION_SECRET` (each ≥ 32 chars, e.g.
  `node -e "console.log(require('crypto').randomBytes(48).toString('base64'))"`)

## 1. Install and build

```bash
pnpm install
pnpm build        # Astro server build via @astrojs/cloudflare
```

## 2. Deploy the app worker (first deploy provisions resources)

`cloudflare.config.ts` at the repo root declares the bindings; the first
`cf deploy` provisions the D1 database, KV namespace, R2 bucket and queue
automatically (`--provision` is on by default).

A worker that does not exist yet cannot have secrets set in advance, so the
first deploy supplies them via a secrets file (gitignored `.env*`):

```bash
# .env.production (repo root, gitignored)
SESSION_SECRET=<32+ random chars>
ENCRYPTION_KEY=<32+ random chars>
DATAFORSEO_LOGIN=<optional; placeholder disables research features>
DATAFORSEO_PASSWORD=<optional>
STRIPE_SECRET_KEY=<optional placeholder; checkout reports provider_not_configured>
STRIPE_WEBHOOK_SECRET=<optional placeholder>

pnpm exec cf deploy --secrets-file .env.production
```

Later deploys need no secrets file (rotate a secret with
`pnpm exec cf workers secrets update <NAME> --worker openseotracker --text '<value>' --type secret_text`).

## 3. Apply migrations to the remote database

Remote is the default; omit `--local`:

```bash
pnpm exec cf d1 migrations apply openseotracker-db --dir src/db/migrations
```

The command applies all pending migrations (currently 0000–0009; Phase 4
competitor tables ship in `0009_smart_meggan.sql`).

## 4. Deploy the jobs worker

The jobs worker is a separate deployable project in `workers/jobs/` (own
`cloudflare.config.ts`, vite build and lockfile): it hosts the queue consumer
for `openseotracker-jobs` and the cron trigger (`jobs.requeue_stale`,
`rank_tracking.dispatch_due`, `site_audit.resume`, `backlink.dispatch_due`,
`ai_visibility.dispatch_due` — every 15 min). It MUST be deployed for jobs to
execute; the app worker only produces messages.

```bash
cd workers/jobs
pnpm install
pnpm exec cf deploy --secrets-file ../../.env.jobs   # first deploy
```

`workers/jobs/cloudflare.config.ts` binds D1 **by name** in production mode
(the fixed local-simulator id is development-only), so both workers share the
same `openseotracker-db` without copying the provisioned id by hand. The jobs
worker declares `SESSION_SECRET` and `ENCRYPTION_KEY`; its secrets file only
needs those two. Later deploys: `pnpm exec cf deploy`.

## 5. Verify

```bash
curl https://<your-domain>/api/health
```

Then register an account through the UI and confirm a job round-trip
(POST /api/jobs/example → audit event appears) to validate the queue wiring.

## Environments

| Binding      | Local dev                      | Production                                                   |
| ------------ | ------------------------------ | ------------------------------------------------------------ |
| DB (D1)      | fixed dev ID, `--local` sqlite | `openseotracker-db` bound by name                            |
| CACHE (KV)   | local simulator                | provisioned namespace                                        |
| STORAGE (R2) | local simulator                | provisioned bucket                                           |
| JOBS_QUEUE   | auxiliary worker, `devOnly`    | provisioned queue + consumer                                 |
| Secrets      | `.dev.vars`                    | `--secrets-file` (first deploy), `cf workers secrets update` |

## CI suggestion

`pnpm lint && pnpm typecheck && pnpm test && pnpm e2e && pnpm build` on every
PR; deploy steps stay manual until Cloudflare credentials exist in CI secrets.

## Billing (Phase 8, optional)

Enable only when connecting Stripe (Doc/BILLING.md §6):
`STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` (secrets) and `PLAN_PRICE_IDS`
(JSON var mapping each paid plan to its provider price ids). Checkout and the
portal return a safe `provider_not_configured` error while these are unset;
webhook deliveries without a configured secret are rejected.
