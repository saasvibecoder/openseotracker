# Usage Tracking & Quota Enforcement (Phase 8)

All quota enforcement is server-side and centralized in one service —
`UsageService` (`src/server/application/usage-service.ts`). No SEO module
implements its own limits. The frontend displays persisted counters only and
never computes allowances.

## 1. Dimensions

Configured in `src/server/billing/plans.ts` (one `PlanLimits` object per
plan, `UNLIMITED = -1` allowed):

| Metric                      | Enforcement model                                                                                          |
| --------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `projects`                  | count (live resource count vs limit)                                                                       |
| `tracked_keywords`          | count                                                                                                      |
| `rank_checks`               | monthly counter: reserve → commit/release                                                                  |
| `keyword_research_requests` | monthly counter (synchronous ops)                                                                          |
| `site_audits`               | monthly counter                                                                                            |
| `backlink_analyses`         | monthly counter                                                                                            |
| `ai_visibility_runs`        | monthly counter                                                                                            |
| `exports`                   | monthly counter                                                                                            |
| `providerCostCeilingCents`  | monthly cost ceiling (soft signal in overview; DataForSEO/AI costs are provider-reported, never estimated) |

## 2. Lifecycle

```
before the operation                     after the operation
quota.reserve(org, metric, qty)   ──►    commit(reservation)  on success
  (atomic, throws QuotaExceeded)         release(reservation) on failure
```

- **Reservation is atomic**: a conditional `UPDATE usage_counters SET
reserved = reserved + q WHERE consumed + reserved + q <= limit`. SQLite's
  write lock makes the check-and-increment indivisible, so concurrent requests
  cannot push an org past its hard limit (verified by a concurrent test).
- **Failure policy**: operations that fail (provider error, job failure)
  release their reservation — users are never charged for usage that did not
  happen. Committed usage reflects successful operations only.
- **Idempotency**: reservations carry an idempotency key; repeated calls
  return the original reservation instead of double-counting.
- **Periods**: counters roll per calendar month (UTC); `usage_counters` rows
  are keyed `(org, metric, period_start)`.

## 3. Where enforcement runs today

- Project creation — `projects` count limit (`ProjectService`).
- Tracked-keyword adds — `tracked_keywords` count limit
  (`TrackedKeywordService`).
- Rank checks — `rank_checks` reserve/commit/release around the SERP call
  (`RankCheckService.execute`, shared by the API and the queue executor).
- Keyword research — `keyword_research_requests` reserve/commit/release at the
  API handler (`withResearchQuota`).

These services receive the `UsageService` from the composition root; tests
that build services manually omit it, which skips enforcement (documented
behavior — production wiring always supplies it). Site-audit, backlink and
AI-visibility dispatch points are wired to the same service contract and can
adopt enforcement identically; their per-run metering is not yet wired.

## 4. Warnings and limits

- Warnings at **70 %** and **90 %** and a hard limit at **100 %**
  (`USAGE_WARNING_THRESHOLDS`, `USAGE_HARD_LIMIT` in plans.ts — configurable).
- Reaching a hard limit throws `QuotaExceededError`, mapped by the API to
  HTTP 402 `quota_exceeded` with the metric and limit in `details`, and is
  shown in the dashboard as:
  > "You have reached your monthly rank checks allowance. Upgrade your
  > subscription or wait until your next billing period."

## 5. Dashboard

`/dashboard/billing` (React `Billing.tsx`) renders the current subscription,
per-metric usage bars (consumed + reserved vs limit), warning states, reset
date and plan comparison — all from `GET /api/usage` and
`GET /api/billing/*` persisted data.

## 6. Tests

`tests/integration/billing.test.ts` §usage: reserve/commit/release, duplicate
reservation idempotency, hard-limit block under concurrency, cross-org
isolation, 70/90 % warnings, count-limit enforcement.
