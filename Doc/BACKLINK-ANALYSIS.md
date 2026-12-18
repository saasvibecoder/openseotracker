# Backlink Analysis (Phase 6)

Analyze the backlink profile of a target domain using real DataForSEO backlinks
data. Same architecture as Phases 2/3/5: the provider adapter is the only path
to the provider, services are org/project-scoped server-side, runs and
snapshots are immutable observations, and missing provider metrics are stored
as `null` — never as 0.

## 1. Core objects

| Table                          | Purpose                                                                                     |
| ------------------------------ | ------------------------------------------------------------------------------------------- |
| `backlink_configs`             | One analysis configuration per project: target domain, crawl depth/limit, frequency, status |
| `backlink_analysis_runs`       | Immutable run record (run type, status, provider cost, counts)                              |
| `backlink_summary_snapshots`   | Immutable profile summary (backlink count, rank, spam score, …)                             |
| `backlinks`                    | Immutable individual backlink records (dedup key SHA-256)                                   |
| `referring_domains`            | Immutable referring-domain observations                                                     |
| `anchor_text_snapshots`        | Immutable anchor-text observations (categorized)                                            |
| `backlink_competitor_profiles` | Competitors from the provider's competitors endpoint, with saved research ids               |
| `backlink_gap_snapshots`       | Domain-intersection observations (per competitor: target has link? competitors link?)       |
| `backlink_opportunities`       | Scored link-building opportunities (model v1), with status                                  |
| `backlink_tracking_schedules`  | Cron bookkeeping per config (`next_run_at`, frequency, status)                              |
| `backlink_alert_rules`         | Alert rules per config (new referring domain, rank drop, lost link)                         |
| `backlink_alert_events`        | Fired alerts; unique per `(rule, subject, event_type)` — dedup by DB                        |
| `backlink_exports`             | CSV export metadata (same lifecycle as Phase 2 `research_exports`)                          |
| `backlink_provider_history`    | Historical comparison source: saved raw profiles per run                                    |

Migration files: `0005_safe_ravenous.sql` + `0006_flat_vector.sql` (appended
after the Phase 5 `0004_stiff_marvex.sql`).

## 2. Provider endpoints used

All through the existing `DataForSEOProvider` (Phase 2 adapter — same client,
auth, retry, timeout, concurrency limit and `takeLastUsage()` cost ledger):

- `v3/backlinks/summary/live` — profile summary
- `v3/backlinks/backlinks/live` — individual backlink records (paged)
- `v3/backlinks/referring_domains/live` — referring domains
- `v3/backlinks/anchors/live` — anchor texts
- `v3/backlinks/backlink_competitors/live` — competitor discovery
- `v3/backlinks/domain_intersection/live` — gap analysis
- `v3/backlinks/page_intersection/live` — page-level gap detail
- `v3/backlinks/timeseries` — historical comparison

Every call records a `usage_events` row with `operationType: 'backlink_analysis'`
and the provider-reported cost only (never an estimate).

## 3. Data rules

- **Missing metrics are null.** A referring domain without a rank, a backlink
  without a spam score, etc., are stored as `null`, never coerced to 0.
- **Immutable observations.** Runs, snapshots, backlinks, referring domains,
  anchors, gap snapshots and history rows are never updated; new runs insert
  new rows.
- **Dedup keys.** Backlink records carry a SHA-256 `dedup_key` built from
  source/target/anchor (`backlinkDedupKey` in `src/server/domain/backlinks.ts`);
  duplicate provider records are skipped, not double-counted.
- **Anchors.** Normalized (`normalizeAnchor` — empty text becomes `(empty)`) and
  categorized into the fixed `ANCHOR_CATEGORIES` taxonomy.
- **Gaps** are classified by `classifyGap`: `shared` (target has the link too),
  `target_only`, `competitor_only`, `multi_competitor` (>1 competitors link).

## 4. Opportunity score (model v1)

`scoreOpportunity` (`src/server/domain/backlinks.ts`) is an OpenSeoTracker
prioritization metric — **not** a Google or DataForSEO metric. Range 0–100;
missing inputs are neutral (0.5), never zero; provider spam score (0–10) applies
up to a 20-point penalty.

| Input                       | Weight | Normalization                           |
| --------------------------- | ------ | --------------------------------------- |
| Competitors receiving links | 0.35   | 1 → 0.33, 2 → 0.66, 3+ → 1.0            |
| Referring domain rank       | 0.25   | rank / 1000 (missing → neutral)         |
| Dofollow status             | 0.15   | dofollow 1.0, nofollow 0.0, unknown 0.5 |
| Backlink count              | 0.15   | log-scaled, 10+ → 1.0                   |
| Freshness (last seen)       | 0.10   | within 90 days → 1.0, older decays      |

Scored rows are stamped with `OPPORTUNITY_SCORE_VERSION = 'v1'` so future model
changes remain auditable.

## 5. Background processing

Seven job types (`BACKLINK_JOB_TYPES` in
`src/server/application/backlink-service.ts`), executed by
`registerBacklinkExecutors` (composition root):

| Job type                        | Purpose                                                 |
| ------------------------------- | ------------------------------------------------------- |
| `backlink_summary`              | Profile summary snapshot (+ backlink record collection) |
| `backlink_collection`           | Backlink records, referring domains, anchors            |
| `referring_domain_collection`   | Referring domains only                                  |
| `anchor_collection`             | Anchors only                                            |
| `backlink_competitor_discovery` | Discover competitors for the config's target domain     |
| `backlink_gap_analysis`         | Domain intersection vs. saved competitors, then score   |
| `backlink_historical_analysis`  | Timeseries comparison vs. saved history                 |

- Idempotency keys: `backlink:<runType>:<runId>` for run-driven jobs,
  `backlink:scheduled:<configId>:<nextRunAt>` for cron-dispatched runs.
- Duplicate queue deliveries are acked without re-run (JobService).
- Org/project always come from the persisted job row; a tampered queue payload
  cannot analyze another tenant's domain.
- The `backlink.dispatch_due` cron task (every 15 min, with
  `jobs.requeue_stale`, `rank_tracking.dispatch_due`, `site_audit.resume`)
  advances `backlink_tracking_schedules` and dispatches due runs.

## 6. API routes

All routes under `/api/backlinks/*`; conventions (auth, Zod contracts, error
mapping, org scoping) identical to the rest of the API.

```
POST   /api/backlinks/configs                        create config
GET    /api/backlinks/configs                        list configs
GET    /api/backlinks/configs/:id                    config details
PATCH  /api/backlinks/configs/:id                    update config
DELETE /api/backlinks/configs/:id                    delete config
POST   /api/backlinks/configs/:id/analyze            start analysis run
GET    /api/backlinks/configs/:id/overview           analytics overview
GET    /api/backlinks/configs/:id/history            historical comparison
GET    /api/backlinks/configs/:id/runs               run list
GET    /api/backlinks/configs/:id/links              backlink records (paged)
GET    /api/backlinks/configs/:id/referring-domains  referring domains
GET    /api/backlinks/configs/:id/anchors            anchor texts
GET/POST /api/backlinks/configs/:id/competitors      list / add competitor
GET    /api/backlinks/configs/:id/competitors/compare comparison view
GET    /api/backlinks/configs/:id/gaps               gap snapshots
GET    /api/backlinks/configs/:id/opportunities      scored opportunities
GET    /api/backlinks/configs/:id/alerts             alert rules + events
PATCH  /api/backlinks/competitors/:id                update competitor
DELETE /api/backlinks/competitors/:id                delete competitor
PATCH  /api/backlinks/opportunities/:id              update status
PATCH  /api/backlinks/alerts/:id                     update rule
POST   /api/backlinks/alerts/:id/acknowledge         acknowledge event
POST   /api/backlinks/exports                        create CSV export
GET    /api/backlinks/exports/:id                    export metadata
```

Mutations require member+ (`project:create`); reads require viewer+.

## 7. UI

`/dashboard/backlinks` (`src/components/react/Backlinks.tsx`, 10 tabs):
overview, links, referring domains, anchors, competitors, gaps, opportunities,
alerts, history, settings. Follows the established design system (states with
`message` prop, `RESULTS_PAGE_SIZE` pagination, no window access during SSR).

## 8. Security

- Every read/write verifies the config (or run/export) belongs to the caller's
  organization **before** returning data; cross-org access is 404/403.
- Queue executors re-derive org/project from the job row.
- Exports are R2-backed for large results (`org/<orgId>/project/<projectId>/backlink-exports/…`),
  downloaded only through the authorized endpoint.
- CSV cells are formula-injection-escaped.

## 9. Tests

- `tests/unit/backlink-domain.test.ts` — dedup keys, anchor normalization and
  categorization, gap classification, score model (weights, neutrality of
  missing data, spam penalty, clamping).
- `tests/integration/backlinks.test.ts` — config CRUD, run dispatch +
  idempotency, record persistence with mocked provider usage, overview/history,
  competitor comparison, alerts (including dedup), exports, cross-tenant denials.

## 10. Limitations

- **Live DataForSEO verification is blocked in this environment** (no API
  credentials, provider is `null`); the tested behavior is the
  `ProviderRequiredError` path and the mocked-provider integration. Costs,
  shapes, and paged endpoints are only verified against the adapter's unit
  tests and provider schemas.
- Historical comparison depends on runs already recorded in
  `backlink_provider_history`; the first run has no prior to compare against.
- The opportunity score is a documented internal heuristic (§4), not an SEO
  ranking signal.
- Only the listed DataForSEO endpoints are used; no crawling or scraping.
