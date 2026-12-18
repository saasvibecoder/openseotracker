# Rank Tracking (Phase 3)

Track keyword positions for target domains using real Google organic SERP data
from DataForSEO. Same architecture as Phase 2: the provider adapter is the only
path to the provider, services are org/project-scoped server-side, and
snapshots are immutable observations.

## 1. Core objects

| Table                     | Purpose                                                                                |
| ------------------------- | -------------------------------------------------------------------------------------- |
| `rank_tracking_configs`   | One tracking configuration: target domain, location/language, device, frequency, depth |
| `tracked_keywords`        | Keywords tracked within a config; unique per `(config, normalized_keyword)`            |
| `rank_snapshots`          | Immutable per-check observation (`found`, `position`, provider cost, status)           |
| `rank_serp_items`         | Normalized organic SERP items stored with each snapshot (unique per `(snapshot, pos)`) |
| `tracked_competitors`     | Competitor domains per config (unique per `(config, domain)`)                          |
| `rank_alert_rules`        | Alert rules (7 types) per config, optionally scoped to one keyword                     |
| `rank_alert_events`       | Fired alerts; unique per `(rule, keyword, snapshot, event_type)` — dedup by DB         |
| `rank_tracking_schedules` | Cron bookkeeping per config (`next_run_at`, frequency, status)                         |
| `rank_exports`            | CSV export metadata (same lifecycle as Phase 2 `research_exports`)                     |

## 2. Position semantics (read this before interpreting data)

- A position is counted **only for organic result types**. Paid ads, packs and
  other features never produce or compare against an organic position.
- `found = false` means "not in the top `observation_depth`"; the snapshot then
  stores `position = null`. **Position is never 0** and never fabricated.
- `averagePosition` in the overview covers only keywords with a detected
  position in the window; not-found keywords are counted separately
  (`notFound` / `distribution.notFound`). This convention is used consistently
  by the UI and exports.
- `change = previous − current`; positive means improvement. `null` on either
  side (first check, not found) yields `null`, never a fake value.
- The best position per competitor comes from the **same stored SERP items** as
  the target's check — competitor comparison costs no extra provider calls.

## 3. Domain matching

`normalizeDomain` strips scheme/`www`/port/path and lowercases. Matching mode
is `subdomain` by default: any depth of subdomain under the target matches
(`blog.example.com` matches `example.com`); `exact` requires hostname equality.
Lookalike domains never match. The tracked domain itself cannot be added as a
competitor (`ConflictError`).

## 4. Checks: two entrypoints, one service

Both the HTTP endpoint `POST /api/rank-tracking/configs/:id/check` and the
queue executor (`rank.check`, registered in `src/server/jobs/executors.ts`)
call `RankCheckService.execute`:

1. Load config + keyword (org-scoped; a keyword must belong to the config).
2. `provider.getSerp(...)` through the Phase 2 `KeywordResearchProvider`
   interface — no second HTTP client or auth path. Fails safely with
   `ProviderRequiredError` when DataForSEO credentials are not configured.
3. Detect position, extract competitor observations and SERP features.
4. Persist the immutable snapshot + SERP items.
5. Record one provider usage event (provider-reported cost only; `null` when
   the provider did not report one).
6. Evaluate enabled alert rules (dedup via the events unique index).

The job payload carries only `{ configId, keywordId }`; org/project come from
the job row, so a tampered payload cannot cross tenant boundaries.

## 5. Scheduling

- `daily` = every 86 400 s, `weekly` = every 604 800 s, measured from the
  config's `next_run_at`.
- The cron task `rank_tracking.dispatch_due` (jobs worker, every 15 min) calls
  `RankSchedulingService.dispatchDue(now)`: for each due active config it
  enqueues one `rank.check` job per active keyword with idempotency key
  `rank-check:<configId>:<keywordId>:<scheduledFor>` and then advances the
  schedule + config `next_run_at` by one period.
- Duplicate dispatch attempts collapse on the idempotency key; duplicate queue
  deliveries are acked without re-execution by `JobService` (see
  Doc/BACKGROUND-JOBS.md).

## 6. Alert types

| Type                  | Fires when (threshold default 3 where applicable)                          |
| --------------------- | -------------------------------------------------------------------------- |
| `position_gained`     | current improved by ≥ threshold vs previous success snapshot               |
| `position_lost`       | current dropped by ≥ threshold                                             |
| `entered_top_3`       | now ≤ 3 and previously > 3 or unranked                                     |
| `entered_top_10`      | now ≤ 10 and previously > 10 or unranked                                   |
| `dropped_out_top_10`  | previously ≤ 10 and now > 10 or unranked                                   |
| `domain_not_found`    | previously found, now not found                                            |
| `competitor_overtook` | a tracked competitor's best position beats the target's (or target absent) |

Rules can be scoped to a single keyword (`tracked_keyword_id`) or apply to all
keywords in the config. Events acknowledge via
`POST /api/rank-tracking/alerts/:id/acknowledge`.

## 7. API surface

```
POST   /api/rank-tracking/configs                      create config
GET    /api/rank-tracking/configs?orgId&projectId      list configs
GET    /api/rank-tracking/configs/:id?orgId            get config
PATCH  /api/rank-tracking/configs/:id?orgId            update fields / status
DELETE /api/rank-tracking/configs/:id?orgId            delete config
GET    /api/rank-tracking/configs/:id/keywords         keywords + latest/previous positions
POST   /api/rank-tracking/configs/:id/keywords         add keywords (dedup, max 1000)
POST   /api/rank-tracking/configs/:id/keywords/import  import from a research session (max 100)
GET    /api/rank-tracking/keywords/:id/history?orgId   snapshot history for one keyword
PATCH  /api/rank-tracking/keywords/:id                 pause/resume a keyword
DELETE /api/rank-tracking/keywords/:id                 remove a keyword
POST   /api/rank-tracking/configs/:id/check            run one check now (sync)
GET    /api/rank-tracking/configs/:id/overview         aggregate metrics
GET    /api/rank-tracking/configs/:id/history          position points over a range
GET    /api/rank-tracking/configs/:id/competitors      competitor comparison
POST   /api/rank-tracking/configs/:id/competitors      add competitor
DELETE /api/rank-tracking/competitors/:id?orgId        remove competitor
GET    /api/rank-tracking/configs/:id/alerts           rules + events
POST   /api/rank-tracking/alerts                       create rule
PATCH  /api/rank-tracking/alerts/:id                   enable/disable / threshold
POST   /api/rank-tracking/alerts/:id/acknowledge       acknowledge an event
POST   /api/rank-tracking/exports                      create CSV export
GET    /api/rank-tracking/exports/:id?orgId            export metadata
GET    /api/rank-tracking/exports/:id/download?orgId   authenticated CSV download
```

All endpoints follow Doc/API-CONVENTIONS.md (`{ data }` / `{ error }`),
require a session, and resolve org/project authorization server-side. Every
mutation requires `project:create` (member+); reads require `project:read`.

## 8. UI

`/dashboard/rank-tracking` (React island `src/components/react/RankTracking.tsx`)
with tabs: Overview, Keywords, Competitors, Alerts, Settings (config CRUD +
CSV export). Unavailable metrics render as `—`; zero renders as `0`.

## 9. Exports

CSV columns: Keyword, Position, Previous Position, Found, Ranking URL,
Location, Language, Device, Last Checked. Values are formula-injection
escaped (leading `= + - @ tab CR` get a `'` prefix) and RFC-4180 quoted;
downloads are UTF-8 with BOM, `private, no-store`. Exports >1000 rows go
through R2 under `org/<orgId>/project/<projectId>/rank-exports/<id>.csv`;
downloads regenerate from D1 otherwise — never via a public URL and never via
a provider call.

## 10. Limits

- Observation depth 10–700 (provider-supported range).
- Max 1000 keywords per add request, 100 per research import.
- One `rank.check` job per keyword per scheduled run (no batch endpoint yet).
