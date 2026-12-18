# Competitor Analysis (Phase 4)

Competitor discovery, domain comparison, keyword-gap analysis and an
opportunity pipeline, powered by the DataForSEO Labs endpoints through the
same Phase 2 provider adapter (one HTTP client, one authentication path, one
usage tracker). Same architecture as Phases 2–3: services are org/project
-scoped server-side, provider-reported cost is recorded as-is, and stored
observations are immutable.

## 1. Core objects

| Table                          | Purpose                                                                                  |
| ------------------------------ | ---------------------------------------------------------------------------------------- |
| `competitor_analysis_configs`  | One analysis configuration: target domain, market, collection limits (`settings` JSON)   |
| `competitor_domains`           | Canonical competitor registry per config (unique per `(config, domain)`)                 |
| `competitor_discovery_runs`    | One provider discovery execution per run                                                 |
| `competitor_discovery_results` | Persisted discovery candidates for the review/approval flow (unique per `(run, domain)`) |
| `competitor_domain_snapshots`  | Immutable domain-level metrics, `source_type` separates provenance                       |
| `competitor_keyword_snapshots` | Immutable keyword-level ranking observations for a domain                                |
| `competitor_analysis_runs`     | One analysis execution (discovery, domain_overview, ranked_keywords, keyword_gap, …)     |
| `competitor_keyword_gaps`      | Persisted comparison rows for one gap-analysis run                                       |
| `competitor_opportunities`     | Opportunity pipeline (unique per `(config, keyword, opportunity_type)`)                  |
| `competitor_exports`           | CSV export metadata (same lifecycle as Phase 2/3 exports)                                |

`competitor_domains` is deliberately separate from the Phase 3
`tracked_competitors` table: that table has a NOT NULL foreign key to a rank
-tracking configuration and different lifecycle semantics (alerts vs. gap
analysis).

## 2. Provenance and immutability

- Every snapshot row carries `source_type`:
  - `openseotracker` — collected by OpenSeoTracker from a live provider call.
  - `provider_historical` — provider-supplied history, with `provider_observed_at`
    set to the month the provider reported (never mixed into "collected" data).
- Snapshots are never updated or deleted by analysis flows; new observations
  are new rows. History queries read them in `retrieved_at` order.

## 3. Discovery and user confirmation

Discovery (`competitors_domain` endpoint) returns candidate domains from the
target's ranking keyword space:

- The target domain itself is always excluded from discovery results.
- Candidates are persisted in `competitor_discovery_results` with
  `relevance_status = 'pending'`; they are **not** competitors until the user
  confirms. Reviewing a candidate as `relevant` creates (or reuses) a
  `competitor_domains` row with `discovery_source = 'discovery'` and
  `monitoring_status = 'monitored'`. `irrelevant` / `ignored` only mark the
  candidate; no competitor row is created.
- Manual additions by a user are immediately `relevant` + `monitored` with
  `discovery_source = 'manual'`.

## 4. Domain matching and keyword identity

- `normalizeDomain` strips scheme/`www`/port/path and lowercases; the target
  domain can never be added as its own competitor.
- `rootDomain` approximates the registrable domain (keeps two-part public
  suffixes such as `co.uk` together) for grouping discovery candidates.
- Keyword identity = canonical keyword (trim, collapse whitespace, lowercase)
  - location + language. **No fuzzy keyword matching**: two keywords are the
    same only when their canonical forms are identical.

## 5. Keyword gap analysis

For each monitored competitor, the union of the target's and the competitor's
latest keyword observations is classified:

| Category            | Meaning                                          |
| ------------------- | ------------------------------------------------ |
| `shared`            | Both domains rank                                |
| `missing`           | Competitor ranks, target does not                |
| `target_unique`     | Target ranks, competitor does not                |
| `competitor_unique` | (classification helper; both-null yields no row) |

Derived per row: `position_difference = competitor − target` (positive means
the target ranks better), `opportunity_score` (below). Aggregate overlap uses
`overlapPercentage(shared, targetOnly, competitorOnly) = shared / union × 100`;
a zero denominator yields `null` (no data), never `0%`.

Missing keyword data can be collected inline during the gap run
(`collectMissing`, default on), bounded by the configuration's
`keywordCollectionLimit`.

## 6. Opportunity scoring model — version `v1`

The score is an **internal OpenSeoTracker prioritization heuristic, not a
Google or DataForSEO metric**. Every gap row stores `score_version` so a model
change never silently rewrites history.

| Component   | Points | Rule                                                                                                 |
| ----------- | ------ | ---------------------------------------------------------------------------------------------------- |
| Volume      | 0–40   | `min(40, round(log10(1 + volume) × 12))`; missing volume contributes 0 and is flagged                |
| Intent      | 0–15   | commercial/transactional 15, navigational 8, informational 5; missing flagged                        |
| Gap         | 0–25   | not ranking 25, position > 10 → 15, position > 3 → 8, else 0                                         |
| Competition | 0–20   | best competitor ≤3 → 4, ≤10 → 10, ≤20 → 16, else 20; −2 per additional competing competitor, floor 0 |

Total = min(100, sum). Missing inputs are listed in `missingInputs` (per-row
computation) and never silently zeroed. A `suggested_type` is derived:
`missing_keyword` (target not ranking), `weak_ranking` (position > 10),
otherwise `shared_improvement`. Extra facets (`high_volume` ≥ 1000,
`commercial_intent`, `long_tail` ≤ 6 words with known volume < 100) are
computed from raw observations.

Opportunities are upserted per `(config, keyword, opportunity_type)`; an
existing row keeps its pipeline status (`new → reviewed → saved / dismissed`),
priority and notes.

## 7. Provider endpoints used

| Operation         | Endpoint                                                        |
| ----------------- | --------------------------------------------------------------- |
| Discovery         | `/dataforseo_labs/google/competitors_domain/live`               |
| Ranked keywords   | `/dataforseo_labs/google/ranked_keywords/live` (paged, bounded) |
| Domain comparison | `/dataforseo_labs/google/domain_rank_overview/live`             |
| Intersection      | `/dataforseo_labs/google/domain_intersection/live`              |
| Historical        | `/dataforseo_labs/google/historical_rank_overview/live`         |
| SERP competitors  | `/dataforseo_labs/google/serp_competitors/live`                 |

All calls go through the Phase 2 adapter (`call()`: auth, bounded retries with
jitter, 30s timeout, concurrency limiter, `takeLastUsage`). Usage events use
operation types `competitor_discovery`, `competitor_domain_overview`,
`competitor_ranked_keywords`, `competitor_keyword_gap`,
`competitor_historical`. Costs are provider-reported only — never estimated.

## 8. Caching and freshness

Domain-overview results honor the configuration's `cacheTtlSeconds` setting
(default 86 400, range 0–604 800). A fresh `openseotracker` snapshot for the
same domain/market is reused instead of re-calling the provider; `forceRefresh`
bypasses the check. KV cache keys are org-namespaced via `buildCacheKey` plus
`providerCacheKey` (provider, endpoint, domain, location, language, extras).

## 9. Async execution and idempotency

All provider-backed analyses run on the jobs queue; the HTTP layer creates a
run row and enqueues a job, then returns `202 { run }`. Status is polled via
`GET /api/competitor-analysis/runs/:id`.

| Job type                        | Idempotency key                              |
| ------------------------------- | -------------------------------------------- |
| `competitor.discovery`          | `competitor-discovery:<configId>:<UTC date>` |
| `competitor.domain_overview`    | `competitor-overview:<runId>`                |
| `competitor.keyword_collection` | `competitor-keywords:<runId>`                |
| `competitor.keyword_gap`        | `competitor-gap:<runId>`                     |
| `competitor.historical`         | `competitor-historical:<runId>`              |
| `competitor.export`             | `competitor-export:<exportId>`               |

Executors take org/project from the **job row**, never the payload, so a
tampered payload cannot cross tenant boundaries. Duplicate queue deliveries
are acked by the JobService lifecycle without re-running the operation.
Retriable provider errors (`PROVIDER_TIMEOUT`, `PROVIDER_UNAVAILABLE`,
`RATE_LIMITED`) rethrow for bounded queue retries; terminal provider errors
fail the run with the provider error code.

## 10. Exports

Seven CSV export types (`discovered_competitors`, `domain_comparison`,
`keyword_gaps`, `shared_keywords`, `competitor_keywords`, `opportunities`,
`historical_metrics`). ≤ 1000 rows are served inline from D1; larger exports
are stored in R2 under
`org/<orgId>/project/<projectId>/competitor-exports/<exportId>.csv` and served
through the authenticated download endpoint only (never public URLs). CSV
cells are formula-injection escaped. Downloads regenerate from persisted data
— a download never triggers a provider call.

## 11. Not implemented (out of scope for Phase 4)

Backlinks, site crawling, AI visibility, billing, MCP, external
notifications. Live DataForSEO verification remains blocked until credentials
are configured (see Doc/PROVIDER-USAGE.md).
