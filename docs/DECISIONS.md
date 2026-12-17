# Decisions

Rationale for the non-obvious choices in Phase 0. The spec file ("Phase 0.md")
was not available to this session; where the prompt and reality conflicted,
the resolution is recorded here.

## Astro 7 + `@astrojs/cloudflare` 15

Astro's Cloudflare adapter now builds on `@cloudflare/vite-plugin`, giving real
workerd in `pnpm dev` (bindings behave like production). Consequences adopted:

- Env is read via `import { env } from 'cloudflare:workers'`
  (`Astro.locals.runtime.env` was removed in Astro 6).
- The jobs worker runs as a `devOnly` auxiliary worker in dev; production
  deploys it separately.

## TypeScript 6 (not 7)

`typescript-eslint` requires TS ≤ 6.x (TS 7 native has no programmatic API yet).
Pinned at 6.0.3 so strict typing AND linting both work. Revisit when the
ecosystem catches up.

## Config-first bindings (`cf` CLI 1.1.0)

Bindings (D1, KV, R2, Queue, vars, secrets) are declared in
`cloudflare.config.ts` with `cf/config` builders; `src/lib/env.ts` derives the
runtime type from that file, so config drift is a compile error. Secrets are
declared but valued out-of-band (`.dev.vars` / `cf secret put`).

## Local D1 uses a fixed dev-mode ID

The `cf` local simulator needs a stable database ID for
`cf d1 migrations apply --local`; it is set in `cloudflare.config.ts` only for
`mode === 'development'`. Both the app and the auxiliary jobs worker bind this
ID, which is what makes cross-worker D1 sharing work in local dev.

## Separate jobs worker

Queue consumers and cron triggers need their own worker entrypoint. In dev it
runs alongside the app (auxiliary); in production it deploys with the same
image/config pattern. Both entrypoints build services from the single
composition root, so job behavior cannot diverge between paths.

## API envelope double-wrap fix

Handlers initially wrapped payloads in `{ data: ... }` while `jsonOk` did the
same, producing `{ data: { data: ... } }`. Fixed in Stage 6: handlers pass raw
payloads; `jsonOk` is the only wrapper.

## Rate limiting: fail-open + dev bypass

- Fail-open: if KV errors, requests pass. A caching layer must not become the
  outage point; abuse protection is layered, not load-bearing.
- Dev-only `x-e2e-bypass: 1`: e2e suites share one local IP and would trip the
  register/login budgets. Honored only when `APP_ENV !== 'production'`.

## Composition root + shared services (the Stage 5 proof)

`src/server/composition.ts` is the only module that constructs repositories
and services. The example job proves an HTTP handler and the queue consumer
reach the SAME `AuditService` instance graph — one code path, tested by
`tests/integration/jobs-service.test.ts`.

## React islands stay thin

Islands receive serialized props and call a typed `api-client`; no state
library, no DB access, no credentials. Server-side middleware owns all
authorization decisions.

## Testing against real services

Integration tests run on a real D1 surface via a `node:sqlite` adapter
(`tests/helpers/d1-adapter.ts`) instead of mocking Drizzle — isolation and
job-lifecycle tests exercise actual SQL, indexes, and UNIQUE constraints
(idempotency relies on the real UNIQUE index).

## Docs written without the spec

"Phase 0.md" was referenced by the task prompt but never provided. The
10 mandatory tests were implemented as the suite this repo ships (33 tests:
27 Vitest + 6 Playwright) covering the prompt's named verification points.
If the spec surfaces later, reconcile against docs/DECISIONS.md first.
