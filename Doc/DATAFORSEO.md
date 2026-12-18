# DataForSEO Integration

Phase 2 keyword research talks to the DataForSEO API v3 through a dedicated
adapter (`src/server/providers/dataforseo/`). This document covers endpoints,
authentication, parameters, normalization, error mapping, limits, and pricing
semantics.

Reference: https://docs.dataforseo.com/

## 1. Endpoints used

| Purpose                            | Endpoint                                                   |
| ---------------------------------- | ---------------------------------------------------------- |
| Keyword suggestions + Labs metrics | `POST /v3/dataforseo_labs/google/keyword_suggestions/live` |
| Keyword metrics (overview)         | `POST /v3/dataforseo_labs/google/keyword_overview/live`    |
| Bulk search volume (Google Ads)    | `POST /v3/keywords_data/google_ads/search_volume/live`     |
| Organic SERP                       | `POST /v3/serp/google/organic/live/advanced`               |

Connection validation reuses the keyword-suggestions endpoint with a one-result
probe (`POST /api/admin/providers/dataforseo/test` triggers it).

## 2. Authentication

HTTP Basic auth with `DATAFORSEO_LOGIN` / `DATAFORSEO_PASSWORD`.

- Credentials are read **only** from Cloudflare Worker secrets (see
  DEPLOYMENT.md §3). They never reach React, API responses, or logs.
- Locally: `.dev.vars` (see `.dev.vars.example`). Leave both empty to run the
  app with the provider disabled — services then return a safe
  "provider not configured" error instead of calling out.

## 3. Request parameters

Only documented DataForSEO parameters are sent:

- Suggestions: `keyword`, `location_code`, `language_code`, `limit` (max 200),
  `offset`, `include_seed_keyword`, `include_serp_info`.
- Metrics (overview): `keywords` (max 700 per request), `location_code`,
  `language_code`, `include_serp_info`, `include_monthly_searches`.
- Bulk search volume: `keywords` (max 1000), `location_code`, `language_code`.
- SERP: `keyword`, `location_code`, `language_code`, `device`
  (`desktop` | `mobile`), `depth` (10–700).

Location and language codes are passed through to the provider; the UI offers a
configurable list (`src/lib/geo.ts`) but nothing is hardcoded to one market and
no combination is silently substituted.

## 4. Response normalization

Raw provider payloads are validated with Zod (`schemas.ts`) and mapped to
internal models (`types.ts`): `NormalizedKeywordResult`, `NormalizedSerpResult`,
`SerpItem`. The domain never imports raw DataForSEO types.

Key semantics:

- Missing metrics stay `null` — never coerced to `0`.
- `cpc` is kept as a decimal string plus an ISO currency code
  (`cpcCurrency`). Google Ads / Labs CPC data is reported in USD by the
  provider; the currency travels with the value.
- `competition` is the **paid**-ads competition index (0..1) with a
  `competitionLevel` label (LOW/MEDIUM/HIGH). It is not organic ranking
  difficulty. `keywordDifficulty` is stored only when the provider supplies
  `keyword_properties.keyword_difficulty` (a documented Labs source).
- `searchIntent` comes from `search_intent_info.main_intent`.
- `monthlySearches` preserves per-month volumes including `null` months.
- SERP items keep `position`, `type`, `title`, `url`, `domain`, `description`,
  `displayed_url`, `breadcrumb`; unknown extra fields are not fabricated.

## 5. Error handling and mapping

DataForSEO can answer HTTP 200 with an internal error status, so the adapter
inspects the HTTP status, the top-level `status_code` / `status_message`,
`tasks_error`, and each task's `status_code` / `status_message` before reading
`result`. Internal codes map to normalized errors:

| Condition                      | Normalized code          | Retryable |
| ------------------------------ | ------------------------ | --------- |
| HTTP 401 / status 40001, 40103 | `INVALID_CREDENTIALS`    | no        |
| HTTP 402 / status 40002        | `INSUFFICIENT_BALANCE`   | no        |
| status 40000 / HTTP 4xx        | `INVALID_REQUEST`        | no        |
| status 40006 / HTTP 429        | `RATE_LIMITED`           | yes       |
| status 50000 / HTTP 5xx        | `PROVIDER_UNAVAILABLE`   | yes       |
| network/abort timeout          | `PROVIDER_TIMEOUT`       | yes       |
| empty `result` / no tasks      | `NO_RESULTS`             | no        |
| anything else                  | `UNKNOWN_PROVIDER_ERROR` | no        |

Retries: at most 3 attempts with exponential backoff plus jitter (500 ms base,
capped at 5 s) for retryable errors only. Request timeout is 30 s via
`AbortSignal`. All calls pass through a central concurrency limiter
(max 4 in-flight, ≥100 ms spacing) so user requests can never open unrestricted
parallel provider traffic.

Users only ever see safe messages (`safeProviderMessage`); raw provider
messages are logged server-side without credentials.

## 6. Rate limits and pricing

- Concurrency and spacing are enforced centrally in
  `src/server/providers/concurrency.ts`.
- The provider reports a monetary `cost` per call (USD). The adapter captures
  it (`takeLastUsage()`) and the usage service stores the **actual reported
  cost** in `provider_usage_events`. The app never estimates cost from result
  counts; failed calls record `null` cost.
- DataForSEO bills per request; consult their pricing page for current rates.

## 7. Local testing

CI tests mock HTTP (`fetchImpl` injection) and never need credentials — see
`tests/unit/providers/dataforseo-adapter.test.ts`. A live integration check can
be run manually:

```bash
# with real credentials in .dev.vars
pnpm dev
curl -X POST localhost:4321/api/admin/providers/dataforseo/test \
  -H 'Content-Type: application/json' \
  -d '{"orgId":"<your-org-id>"}' -b <session-cookie>
```

## 8. Production secrets

```bash
cf secret put DATAFORSEO_LOGIN     # per worker: app and jobs worker
cf secret put DATAFORSEO_PASSWORD
```

Never commit credentials; `.dev.vars` is git-ignored.
