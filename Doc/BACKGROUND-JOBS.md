# Background Jobs

Queue-driven, ledger-backed job system. The `jobs` table (Doc/DATABASE.md) is
the source of truth; the queue only carries `{ jobId }` pointers.

## Pieces

| Piece          | File                                             | Role                                                                         |
| -------------- | ------------------------------------------------ | ---------------------------------------------------------------------------- |
| JobService     | `src/server/application/job-service.ts`          | create / dispatch / claim / complete / fail / handleMessage / requeueStale   |
| JobRepository  | `src/server/infrastructure/db/job-repository.ts` | D1 persistence                                                               |
| Queue producer | `src/server/infrastructure/queue.ts`             | thin `send` abstraction                                                      |
| Executors      | `src/server/jobs/executors.ts`                   | `type → executor` registry, registered in the composition root               |
| Consumer       | `workers/jobs/main.ts`                           | queue consumer + cron, builds the SAME services via `composition.ts`         |
| Cron           | `src/server/jobs/cron.ts`                        | task list: `jobs.requeue_stale`, `rank_tracking.dispatch_due` (every 15 min) |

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
