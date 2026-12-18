# API Conventions

All HTTP API routes live under `/api/*` and flow through the single
entrypoint `src/pages/api/[...route].ts` → `src/server/api/router.ts`.

## Response envelope

Every response — success or error — uses exactly one shape:

```json
// success
{ "data": { ... } }

// error
{ "error": { "code": "validation_error", "message": "...", "details": [...] } }
```

`data` is always the payload (never double-wrapped). Error `code` is one of
`bad_request | validation_error | unauthorized | forbidden | not_found |
conflict | rate_limited | internal_error | not_implemented`, mapped to HTTP
statuses 400/422/401/403/404/409/429/500/503 in `src/server/api/responses.ts`.

## Validation

Request bodies are validated with Zod contracts in
`src/server/api/contracts.ts`. Handlers never touch `request.json()` without
parsing it through `parseJsonBody`, which throws a `ValidationError` rendered
as 422 with per-field `details: [{ path, message }]`.

## Routes (Phase 0)

| Method | Path                     | Auth     | Min role | Purpose                                 |
| ------ | ------------------------ | -------- | -------- | --------------------------------------- |
| POST   | /api/auth/register       | none     | —        | Create user + org, sets session cookie  |
| POST   | /api/auth/login          | none     | —        | Verify password, sets session cookie    |
| POST   | /api/auth/logout         | optional | —        | Destroy session, clears cookie          |
| GET    | /api/me                  | required | —        | Current user + membership               |
| POST   | /api/audit-events        | required | member   | Record an audit event                   |
| GET    | /api/audit-events?orgId= | required | viewer   | List org audit events (max 50)          |
| POST   | /api/jobs/example        | required | member   | Enqueue example job (idempotency-aware) |
| GET    | /api/health              | none     | —        | Liveness                                |

## Conventions for new routes

1. Add the Zod contract + response type in `contracts.ts`.
2. Add the handler in `handlers.ts`: parse → `requirePrincipal` →
   `hasRole(principal, orgId, minRole)` → service call → `jsonOk`.
3. Register the route in `router.ts` with the correct `auth` level.
4. Tenant scoping happens in the service/repository, never in the client.
5. Never read `Astro.locals` in handlers; everything arrives via `ApiContext`.
6. Cross-origin requests with an `Origin` header are rejected unless the
   origin is the app's own (Doc/SECURITY.md). New routes need no CORS work.

## Status codes

- 201 for successful creation, 202 for accepted async work, 200 otherwise.
- 200 for idempotent re-submission (e.g. duplicate job create returns the
  existing job with `deduplicated: true`).
- 429 carries `Retry-After`.

## Route inventory

- Auth/tenant: `/api/auth/*`, `/api/me`, `/api/organizations*`, `/api/audit-events`, `/api/jobs/*`
- Keyword research (Phase 2): `/api/keyword-research/*`, `/api/admin/providers/dataforseo/test`
- Rank tracking (Phase 3): `/api/rank-tracking/*` — full list in Doc/RANK-TRACKING.md §7
- Competitor analysis (Phase 4): `/api/competitor-analysis/configs` (POST/GET),
  `/configs/:id` (GET/PATCH/DELETE), `/configs/:id/status` (POST),
  `/configs/:id/discover` (POST), `/configs/:id/discoveries` (GET),
  `/discoveries/:id` (GET), `/configs/:id/discovery-results/:rid/review` (POST),
  `/configs/:id/competitors` (GET/POST), `/competitors/:id` (PATCH/DELETE),
  `/configs/:id/domain-comparison` (POST), `/configs/:id/keyword-collection`
  (POST), `/configs/:id/keyword-gap` (POST), `/configs/:id/historical` (POST),
  `/configs/:id/overview` (GET), `/configs/:id/gaps` (GET),
  `/configs/:id/opportunities` (GET), `/opportunities/:id` (PATCH),
  `/configs/:id/runs` (GET), `/runs/:id` (GET), `/configs/:id/exports` (POST),
  `/exports/:id` (GET), `/exports/:id/download` (GET). Long analyses return
  `202 { run }` and are polled via the runs endpoints.
- Backlink analysis (Phase 6): `/api/backlinks/*` — full list in Doc/BACKLINK-ANALYSIS.md §6
- AI integration (Phase 7): `/api/ai/providers*`, `/api/ai-visibility/*`,
  `/api/assistant/*`, `/api/mcp` (JSON-RPC 2.0, bearer token) — full list in
  Doc/AI-INTEGRATION.md §8
- Billing/usage (Phase 8): `/api/billing/*` (incl. signature-verified `/api/billing/webhooks/stripe`), `/api/usage`, `/api/admin/jobs/metrics` — full list in Doc/BILLING.md §3. New error codes: `quota_exceeded` (402), `provider_not_configured` (503).
