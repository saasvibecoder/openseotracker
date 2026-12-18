# Architecture

OpenSeoTracker is a multi-tenant SaaS foundation built on Astro (server-rendered)
running on Cloudflare Workers, with D1 (SQLite) for storage, KV for cache,
R2 for files, and Queues + a dedicated jobs worker for background work.

Phase 0 delivered the application foundation: tooling, app shell, backend
layers, multi-tenancy, job infrastructure, security, and quality gates.
Phase 2 adds the first SEO module — keyword research with a real DataForSEO
integration (provider adapter, application services, persistence, CSV
exports, usage tracking; see Doc/KEYWORD-RESEARCH.md and Doc/DATAFORSEO.md).
Phase 5 adds technical SEO site audits (Doc/SITE-AUDIT.md): a security-hardened
crawler running as queued stage jobs, D1 page observations, issue detection,
and R2-backed report exports. All other features remain out of scope by
design.

## High-level topology

```
                    ┌──────────────────────────────┐
  Browser ──────►   │  Astro app (Cloudflare Worker)│
                    │  - pages (SSR)                │
                    │  - /api/* catch-all router    │
                    │  - middleware (session, CORS, │
                    │    security headers)          │
                    └──────┬───────────────┬───────┘
                           │               │ queue.send
              ┌────────────▼───┐   ┌───────▼────────────────┐
              │ D1 (SQLite)    │   │ Queue: openseotracker-jobs│
              │ KV (CACHE)     │   └───────┬────────────────┘
              │ R2 (STORAGE)   │   ┌───────▼────────────────┐
              └────────────────┘   │ Jobs worker (separate) │
                                   │ - queue consumer       │
                                   │ - cron (requeue stale) │
                                   └───────┬────────────────┘
                                           │ same D1, same services
                                   ┌───────▼────────────────┐
                                   │ D1 + KV (same bindings)│
                                   └────────────────────────┘
```

## Layers

| Layer          | Location                                                  | Rules                                                                              |
| -------------- | --------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| Pages / UI     | `src/pages`, `src/layouts`, `src/components`              | No business logic, no DB access, no credentials. React islands are presentational. |
| API            | `src/server/api` (contracts, handlers, router, responses) | Zod validation, typed contracts, single response envelope, error mapping.          |
| Application    | `src/server/application` (services)                       | Use-cases shared by HTTP handlers AND background consumers.                        |
| Domain         | `src/server/domain`                                       | Errors, principal, roles. No I/O.                                                  |
| Infrastructure | `src/server/infrastructure`                               | Drizzle repositories, KV cache, R2 storage, queue producer.                        |
| Security       | `src/server/security`                                     | Password hashing, session token hashing, rate limiting.                            |
| Composition    | `src/server/composition.ts`                               | The ONLY place infrastructure is wired to services.                                |

## Request flow (HTTP)

1. `src/middleware.ts` — CORS check for `/api/*`, session cookie → principal
   (`Astro.locals.principal`), route protection redirects, security headers.
2. `src/pages/api/[...route].ts` — single entrypoint, builds `ApiContext`
   (env, services, principal, client IP).
3. `src/server/api/router.ts` — method+path dispatch, auth requirement.
4. Handler — Zod parse, role check (`hasRole`), service call, envelope response.
5. Errors — domain errors mapped to the standard envelope in `mapDomainError`.

## Background flow (jobs)

1. HTTP handler (or cron) calls `JobService.createJob` → `dispatch` → queue.
2. Jobs worker consumer receives `{ jobId }`, calls the SAME `JobService`
   built from the same composition root.
3. `JobService.handleMessage` claims the job, resolves its executor, executes,
   persists terminal state. Duplicate deliveries are acked without re-execution
   (idempotency by job status). Failures retry until `maxAttempts`.

Executors are registered once inside the composition root
(`registerAllExecutors`), so a job behaves identically no matter which
entrypoint created or consumed it.

## Provider integrations

External SEO data providers sit behind interfaces in
`src/server/providers/types.ts`. The only implementation is
`DataForSEOProvider` (HTTP Basic auth from Worker secrets, bounded retries,
central concurrency limiting, Zod-validated responses, normalized domain
models). Application services depend on the interface, never on raw provider
payloads, and every call records a usage event (Doc/PROVIDER-USAGE.md). When
the provider credentials are absent the provider is not constructed and
requests fail with a safe "not configured" error.

Phase 3 rank tracking (Doc/RANK-TRACKING.md) sits on the same spine:
`RankCheckService` is called by both the HTTP check endpoint and the
`rank.check` queue executor; `rank_tracking.dispatch_due` (cron on the jobs
worker) enqueues checks with per-run idempotency keys. Competitor comparison
reuses the stored SERP items — no extra provider calls.

Phase 5 site audits (Doc/SITE-AUDIT.md) run entirely on internal
infrastructure: the audit lifecycle is a chain of queued, idempotency-keyed
stage jobs (`audit.initialize` → … → `audit.generate-report`) with fan-out
`audit.crawl-page`/`audit.analyze-page` jobs per page; the `site_audit.resume`
cron task recovers stalled runs. There is no Workflows binding in this
project, so Queues carry the whole orchestration; every executor takes
org/project from the job row, keeping the queue payload untrusted.

## Multi-tenancy

- Every tenant-scoped table carries `orgId` (see Doc/DATABASE.md).
- Authorization is server-side only: `hasRole(principal, orgId, minRole)`.
- Repositories scope every query by `orgId`; the data layer is the isolation
  boundary (proven by tests/integration/tenant-isolation.test.ts).
- React components never receive authorization decisions.

## Key decisions

See Doc/DECISIONS.md for the rationale behind Astro 7 + TypeScript 6,
the `cf` config-first binding model, `cloudflare:workers` env access, the
separate jobs worker, and more.
