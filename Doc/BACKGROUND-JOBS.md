# Background Jobs

Queue-driven, ledger-backed job system. The `jobs` table (Doc/DATABASE.md) is
the source of truth; the queue only carries `{ jobId }` pointers.

## Pieces

| Piece          | File                                             | Role                                                                                                                                                     |
| -------------- | ------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| JobService     | `src/server/application/job-service.ts`          | create / dispatch / claim / complete / fail / handleMessage / requeueStale                                                                               |
| JobRepository  | `src/server/infrastructure/db/job-repository.ts` | D1 persistence                                                                                                                                           |
| Queue producer | `src/server/infrastructure/queue.ts`             | thin `send` abstraction                                                                                                                                  |
| Executors      | `src/server/jobs/executors.ts`                   | `type → executor` registry, registered in the composition root                                                                                           |
| Consumer       | `workers/jobs/main.ts`                           | queue consumer + cron, builds the SAME services via `composition.ts`                                                                                     |
| Cron           | `src/server/jobs/cron.ts`                        | task list: `jobs.requeue_stale`, `rank_tracking.dispatch_due`, `site_audit.resume`, `backlink.dispatch_due`, `ai_visibility.dispatch_due` (every 15 min) |

## Lifecycle

```
createJob (status=pending, idempotencyKey?)
   └► dispatch (status=queued) ─► queue.send({ jobId })
                                     └► consumer: handleMessage
                                          ├─ claim (queued→running, attempts++)
                                          ├─ executor(payload)
                                          │    ├─ ok      → completed (+ completedAt)
                                          │    └─ throw   → attempts < maxAttempts
                                          │                  ? retry (running→queued)
                                          │                  : failed (+ error JSON)
                                          └─ duplicate delivery → ack, no re-run
```

- `handleMessage` is idempotent: a job already `running`/`completed`/`failed`
  is acked without executing again. Two concurrent deliveries cannot both run
  the same job.
- Retries re-enqueue with delay; after `maxAttempts` the job persists as
  `failed` with the last error.
- `requeueStale(graceSeconds)` resets jobs stuck in `running` beyond the grace
  window (worker crash mid-execution) back to `queued`, up to `maxAttempts`.

## Idempotency

Callers may pass `idempotencyKey`. `createJob` with an existing key returns
the existing job with `deduplicated: true` instead of creating a second one
(UNIQUE index on `jobs.idempotency_key`). HTTP duplicates answer 200; first
creation answers 202.

## Adding a new job type

1. Define the type constant and Zod-parsed payload contract next to the
   domain feature.
2. Register an executor: `jobs.register(TYPE, async (payload, ctx) => {...})`
   inside `registerAllExecutors` (composition root). Executors receive shared
   services — they are application-layer code, callable from HTTP too.
3. Nothing else: dispatch, retry, idempotency, and tenant scoping are handled
   by JobService.

## Conventions

- Executors must be safe to run more than once per logical job when the
  operation itself is not naturally idempotent; prefer keying side effects on
  the jobId.
- Never execute business logic in the consumer; it only claims and dispatches.
- Jobs carry `orgId`; executors receive it and must keep writes org-scoped.
- Phase 0 ships one generic example: `example.audit_write` writes
  `job.example_executed` through the same AuditService the HTTP API uses.
- Phase 3 adds `rank.check` (see Doc/RANK-TRACKING.md §4): payload
  `{ configId, keywordId }`, org/project taken from the job row, executed by
  `RankCheckService.execute` — the same service the HTTP "check now" endpoint
  uses. Idempotency key `rank-check:<configId>:<keywordId>:<scheduledFor>` for
  cron-dispatched jobs; duplicate queue deliveries are acked without re-run.
- Phase 4 adds six competitor-analysis types (see Doc/COMPETITOR-ANALYSIS.md
  §9): `competitor.discovery`, `competitor.domain_overview`,
  `competitor.keyword_collection`, `competitor.keyword_gap`,
  `competitor.historical`, `competitor.export`. Long analyses return a run ID
  (`202`) and clients poll `GET /api/competitor-analysis/runs/:id`. Executors
  take org/project from the job row; idempotency keys per Doc
  /COMPETITOR-ANALYSIS.md; retriable provider errors rethrow for bounded
  retries, terminal ones fail the run.
- Phase 5 adds the site-audit pipeline (Doc/SITE-AUDIT.md): eight job types
  `audit.initialize`, `audit.discover`, `audit.frontier`, `audit.crawl-page`,
  `audit.analyze-page`, `audit.check-links`, `audit.aggregate`,
  `audit.generate-report`, executed by `registerSiteAuditExecutors`
  (composition root). Every dispatch is idempotency-keyed
  (`audit:<stage>:<runId>[:<pageId>]`), every executor takes org/project from
  the job row (a tampered queue payload cannot crawl for another tenant), and
  each stage persists progress before dispatching the next, so interrupted
  audits are resumed by the `site_audit.resume` cron task with fresh keys.
  Cancellation: the run is marked `cancelled` and in-flight stages stop early.
- Phase 6 adds the backlink pipeline (Doc/BACKLINK-ANALYSIS.md §5): seven job
  types (`backlink_summary`, `backlink_collection`,
  `referring_domain_collection`, `anchor_collection`,
  `backlink_competitor_discovery`, `backlink_gap_analysis`,
  `backlink_historical_analysis`), executed by `registerBacklinkExecutors`
  (composition root). Run-driven dispatches are idempotency-keyed
  `backlink:<runType>:<runId>`, cron-dispatched runs
  `backlink:scheduled:<configId>:<nextRunAt>`; org/project are taken from the
  job row, so a tampered queue payload cannot analyze another tenant's domain.
  The `backlink.dispatch_due` cron task advances schedules and dispatches due
  runs with fresh keys.
- Phase 7 adds the AI visibility pipeline (Doc/AI-INTEGRATION.md §6): job type
  `ai_visibility.run`, executed by `registerAiVisibilityExecutor`. Scheduled
  dispatches are idempotency-keyed `ai-visibility:scheduled:<configId>:<nextRunAt>`
  (manual runs `ai-visibility:run:<runId>`); org/project come from the job row,
  so a tampered queue payload cannot read another tenant's config. Duplicate
  queue deliveries are deduplicated by the job idempotency key plus the unique
  `(run, prompt, engine)` response rows. The `ai_visibility.dispatch_due` cron
  task advances schedules and dispatches due runs with fresh keys; configs with
  no active prompts are re-based instead of dispatching an empty run.
