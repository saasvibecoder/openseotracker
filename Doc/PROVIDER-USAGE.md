# Provider Usage Tracking

Every outbound provider operation produces a row in `provider_usage_events`.
This document covers the schema, cost semantics, and reporting.

## 1. What is recorded

| Field             | Meaning                                                                                                                                                                                                                   |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `provider`        | Always `dataforseo` (for now)                                                                                                                                                                                             |
| `endpoint`        | API path actually called (e.g. `/dataforseo_labs/google/keyword_suggestions/live`)                                                                                                                                        |
| `operation_type`  | `suggestions` / `metrics` / `serp` (Phase 2), `rank_check` (Phase 3), `competitor_discovery` / `competitor_domain_overview` / `competitor_ranked_keywords` / `competitor_keyword_gap` / `competitor_historical` (Phase 4) |
| `requested_count` | Keywords requested (1 for SERP)                                                                                                                                                                                           |
| `returned_count`  | Normalized results returned (success only)                                                                                                                                                                                |
| `provider_cost`   | **Provider-reported** cost, stored as text decimal; `null` when the provider did not report one or the call failed                                                                                                        |
| `currency`        | ISO currency of the cost (DataForSEO reports USD)                                                                                                                                                                         |
| `duration_ms`     | Wall-clock duration of the call including retries                                                                                                                                                                         |
| `status`          | `success` or `error`                                                                                                                                                                                                      |
| `error_code`      | Normalized provider error code (see DATAFORSEO.md §5)                                                                                                                                                                     |
| `request_id`      | Reserved for provider task IDs; `null` today                                                                                                                                                                              |

Rows are org-scoped (and project-scoped when the research had a project) with
indexes on `(org_id, created_at)`, `(org_id, endpoint)`, and `project_id`.

## 2. Cost semantics

- Only **actual provider-reported** costs are stored. The app never estimates
  charges from result counts.
- Failed calls are recorded with `provider_cost = null` and an `error_code` —
  a failure never invents a cost.
- Retries inside the adapter collapse into a single usage event (the adapter
  reports usage once per logical call via `takeLastUsage()`, which is consumed
  exactly once), so queue redelivery or internal retries cannot double-count
  usage.

## 3. Usage summary

`GET /api/keyword-research/usage?orgId=…&projectId=…&since=…` returns:

- `totalRequests`, `successCount`, `errorCount`
- `keywordsResearched` (sum of returned counts)
- `totalCost` (sum of reported costs; `null` when no cost was ever reported)
- `byEndpoint`: requests and cost per endpoint
- `byProject`: requests and cost per project

Access requires membership in the organization (viewer and up); another
organization's usage is never readable. This is cost **visibility** only —
no subscription billing or customer charging exists in this phase.

## 4. Future work

- Attach provider task/request identifiers when a batch API becomes relevant.
- Per-user attribution is already stored (`user_id`); UI breakdowns can build
  on it without schema changes.
- Alerts/budgets, if introduced, must remain read-only over this table.
