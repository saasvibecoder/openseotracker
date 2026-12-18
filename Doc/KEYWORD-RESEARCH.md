# Keyword Research (Phase 2)

The keyword research module: research types, API endpoints, persistence,
history, exports, and the React interface.

## 1. Research types

| Type          | Provider call                                                                | Stored in                                                              |
| ------------- | ---------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| `suggestions` | Labs keyword suggestions                                                     | `keyword_researches` + `keyword_results` + `keyword_metrics_snapshots` |
| `metrics`     | Labs keyword overview (or Google Ads bulk for >700 keywords in later phases) | same                                                                   |
| `serp`        | Organic SERP advanced                                                        | `keyword_researches` + `serp_snapshots` + `serp_items`                 |

Every run: create research record → authorize → provider call (normalized) →
persist → usage event → complete/fail. The same application service
(`KeywordResearchService`) serves HTTP today and queue consumers later; the
persistence path is identical, so a future async mode adds no new persistence
rules.

## 2. API endpoints

All endpoints require a session; org/project authorization is resolved
server-side from the principal (client org IDs are validated, never trusted).

| Method | Path                                         | Notes                                                                                                              |
| ------ | -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| POST   | `/api/keyword-research/suggestions`          | `{orgId, projectId?, keyword, locationCode, languageCode, limit≤200, offset, includeSeedKeyword, includeSerpInfo}` |
| POST   | `/api/keyword-research/metrics`              | `{orgId, projectId?, keywords[1..700], locationCode, languageCode, includeSerpInfo, includeMonthlySearches}`       |
| POST   | `/api/keyword-research/serp`                 | `{orgId, projectId?, keyword, locationCode, languageCode, device, depth 10..700}`                                  |
| GET    | `/api/keyword-research/history`              | `?orgId&type&projectId&from&to&page&pageSize` (≤100/page)                                                          |
| GET    | `/api/keyword-research/history/:id`          | Reopens stored research — **no provider call**                                                                     |
| GET    | `/api/keyword-research/usage`                | `?orgId&projectId&since`                                                                                           |
| POST   | `/api/keyword-research/exports`              | `{orgId, researchId}` → export metadata                                                                            |
| GET    | `/api/keyword-research/exports/:id`          | Export metadata                                                                                                    |
| GET    | `/api/keyword-research/exports/:id/download` | Authenticated CSV download                                                                                         |
| POST   | `/api/admin/providers/dataforseo/test`       | Admin-only connection probe                                                                                        |

Responses use the standard envelope (`Doc/API-CONVENTIONS.md`). Unknown or
foreign org-scoped IDs return `not_found` (no existence leak).

## 3. Persistence

- `keyword_researches`: one row per run, `status`
  pending/running/completed/failed, location + language + type + counts.
- `keyword_results`: normalized keyword rows; `UNIQUE (research_id, keyword)`
  makes result insertion idempotent under queue redelivery.
- `keyword_metrics_snapshots`: append-only history; new research never
  overwrites old observations.
- `serp_snapshots` + `serp_items`: one snapshot per SERP run, items keyed by
  position (`UNIQUE (serp_snapshot_id, position)`).
- `provider_usage_events` / `research_exports`: see PROVIDER-USAGE.md.

All rows carry `organization_id` (and `project_id` where applicable); every
read path in `KeywordResearchRepository` filters by org.

## 4. History

`ResearchHistoryService.list` supports type, project, and date-range filters
with pagination. `get` reopens stored results or SERP snapshots directly from
D1 and never triggers a provider call, so reopening is free.

## 5. CSV exports

`KeywordExportService` builds CSV with the columns Keyword, Location,
Language, Search Volume, CPC, CPC Currency, Competition, Competition Level,
Search Intent, Provider Updated At, Retrieved At.

- Proper escaping (quotes, commas, line breaks, Unicode, UTF-8 with BOM).
- Formula-injection guard: cells starting with `= + - @ \t \r` are prefixed
  with `'`.
- ≤1000 rows are generated inline; larger exports are written to R2 under a
  tenant-scoped key (`org/<orgId>/project/<projectId>/exports/<id>.csv`) and
  downloaded through the authenticated endpoint. No public R2 URLs exist.
- Exports are org-scoped; cross-org IDs 404. SERP sessions are viewed inline
  and are not exportable as keyword CSV.

## 6. UI

`/dashboard/keyword-research` hosts a React island (`KeywordResearch.tsx`) with
three tabs:

- **Research**: type selector (suggestions / metrics / SERP), keyword input,
  location + language selectors (from `src/lib/geo.ts`), device + depth for
  SERP, loading/validation/error states.
- **Results table**: keyword, volume, CPC (with currency), competition,
  competition level, intent, last-updated; sorting, search-within-results,
  client-side pagination, row selection, CSV export. Unavailable metrics show
  "—" and are visually distinct from `0`.
- **History**: filterable list of past sessions; "Open" reopens stored data.
- **Usage**: request/success/keyword/cost cards plus per-endpoint breakdown.

## 7. Location and language

`src/lib/geo.ts` lists 20 locations and 12 languages as UI options. The API
accepts any numeric location code / language string and stores both with every
research session and result. Invalid combinations surface the provider's
`INVALID_REQUEST` mapping — the app never silently substitutes a market.
