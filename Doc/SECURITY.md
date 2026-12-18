# Security

## Sessions

- Opaque 256-bit random tokens (base64url). The cookie holds the raw token;
  D1 stores only its SHA-256 hash (`src/server/security/crypto.ts`).
- Cookie: `httpOnly`, `sameSite=lax`, `secure` in production, `path=/`,
  7-day max-age (`src/lib/auth/cookies.ts`).
- Every request resolves the session server-side in middleware; authorization
  never trusts client state. Logout deletes the session row.

## Passwords

PBKDF2-SHA-256, 100 000 iterations, 16-byte salt, via WebCrypto; stored as a
PHC-style string so the iteration count can migrate per-user later. Verification
uses a constant-time comparison. Password strength is enforced at the contract
layer (min length 12).

## Authorization / tenant isolation

- `Principal` (user + per-org role) is resolved in middleware from the session
  and optionally the `?orgId=` / `x-org-id` selector.
- All permission checks go through the centralized matrix in
  `src/server/domain/authorization.ts` (`can` / `assertCan`), never inline
  role logic:

  | Permission                             | Minimum role |
  | -------------------------------------- | ------------ |
  | org:read, org:read_audit, project:read | viewer       |
  | project:create / update / delete       | member       |
  | org:update                             | admin        |
  | org:delete, org:transfer_ownership     | owner        |

- Organization creators always become `owner` server-side; no public request
  can assign an arbitrary role.
- Project lookups are org-scoped (`findByIdInOrg`), so another org's project
  ID 404s instead of leaking.
- Ownership transfer requires the target to already be a member; the previous
  owner is demoted to admin.
- Repositories scope every query by `orgId` — isolation is enforced in the
  data layer, not by filtering in the UI.
- Proven by `tests/integration/tenant-isolation.test.ts`: org A cannot read
  org B's projects, jobs, or audit events, and role gates are enforced.
- Phase 3 (rank tracking) reuses the same controls: configs, keywords,
  snapshots, competitors, alerts, exports, and usage records are all
  org-scoped; the queue executor takes org/project from the job row (a
  tampered payload cannot cross tenants — proven in
  `tests/integration/rank-tracking.test.ts`); rank check mutations require
  `project:create` (member+); CSV downloads are authenticated and
  `private, no-store`, never public R2 URLs (Doc/RANK-TRACKING.md §9).
- Phase 4 (competitor analysis) reuses the same controls: configs, competitor
  registry, discovery results, runs, gaps, opportunities and exports are all
  org-scoped server-side; job executors take org/project from the job row
  (tampered-payload test in `tests/integration/competitor-analysis.test.ts`);
  mutations require `project:create` (member+), reads `project:read`;
  competitor exports download through the authenticated CSV endpoint only —
  R2 keys are never exposed (Doc/COMPETITOR-ANALYSIS.md §10).

## Environment and secrets

- Bindings are declared in `cloudflare.config.ts` and typed in `src/lib/env.ts`;
  secret _presence_ is validated at startup by `parseEnv` (Zod, min 32 chars).
- Secrets (`SESSION_SECRET`, `ENCRYPTION_KEY`) are never committed: `.dev.vars`
  locally (gitignored, template in `.dev.vars.example`), `cf` secrets at deploy.
- Provider credentials (`DATAFORSEO_LOGIN`, `DATAFORSEO_PASSWORD`) are optional
  Worker secrets read only inside the server-side provider adapter. They are
  never sent to React, never included in API responses, and never logged; with
  them unset the provider is disabled and research returns a safe "not
  configured" error (Doc/DATAFORSEO.md §2).
- Logging (`src/server/logging.ts`) redacts key-like fields
  (`password`, `token`, `secret`, `authorization`, cookie values, …) before
  serialization; errors surface as generic messages, never stack traces.

## Credential encryption strategy (documented, used from Phase 1+)

`ENCRYPTION_KEY` is reserved for encrypting third-party credentials at rest
(e.g. provider API keys Phase 1+ will store). Strategy:

- AES-256-GCM with a key derived from `ENCRYPTION_KEY` via HKDF, per-tenant
  salt, random 12-byte nonce per ciphertext, ciphertext stored as
  `v1.<saltB64>.<nonceB64>.<ciphertextB64>` so the format can rotate.
- Plaintext credentials never appear in logs (redaction) or in API responses;
  decryption happens only inside server-side providers when a call is made.
- Key rotation = write new records with `v2…` and lazily re-encrypt on read.

## Rate limiting

KV-backed fixed window per key (`src/server/security/rate-limit.ts`):

- `register`: 5 per 15 min per IP
- `login`: 10 per 15 min per IP
- Fails OPEN if KV is unavailable (availability over strictness for the
  foundation; revisit with Cloudflare WAF rules for production hardening).
- 429 responses carry `Retry-After`.
- Dev-only bypass: `x-e2e-bypass: 1` is honored only when `APP_ENV !==
'production'`, so e2e suites are not throttled. The header is ignored in
  production; `APP_ENV` is set from the build mode in `cloudflare.config.ts`.

## CSRF

- Session cookie is `SameSite=Lax`, so cross-site navigations do not carry it.
- Cross-origin `/api/*` requests with an `Origin` header are rejected by
  middleware (403) before any handler runs.
- All state-changing endpoints require a JSON body; HTML forms cannot forge
  `application/json` cross-origin without a successful preflight, which the
  CORS policy denies. Together these cover CSRF for Phase 1; a token-based
  scheme is unnecessary until cookie-free or form-post flows appear.

## Account enumeration

- Login returns the same generic `Invalid email or password` for unknown
  emails and wrong passwords, and performs a dummy PBKDF2 verification for
  unknown emails to equalize timing.
- Registration intentionally returns 409 for an existing email: sign-up UX
  (and password managers) depend on it. This is a deliberate, documented
  residual signal.

## HTTP surface

- CORS: `/api/*` rejects any request carrying an `Origin` header that is not
  the app's own origin (localhost allowed in non-production). Same-origin
  requests and non-browser clients (no `Origin`) pass.
- Security headers on every response (`src/middleware.ts`):
  `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`,
  `Referrer-Policy: strict-origin-when-cross-origin`,
  `Permissions-Policy: camera=(), microphone=(), geolocation=()`.
- API errors use generic messages; validation details are field-level only.

## File access policies (R2)

`src/server/infrastructure/storage.ts` builds keys as
`<orgId>/<projectId?>/<entity>/<id>` with path-traversal guards. Object reads
and writes go through server code that resolves the principal's membership
first; there are no public buckets and no pre-signed URLs in Phase 0.
When pre-signed URLs arrive, they must be short-lived (≤ 15 min) and scoped.

Phase 2 exports follow the same policy: large CSV exports are written to R2
under `org/<orgId>/project/<projectId>/exports/<exportId>.csv` and are only
reachable through the authenticated
`GET /api/keyword-research/exports/:id/download` endpoint, which re-resolves
membership and org-scopes the lookup on every request. No public or pre-signed
URLs are ever issued for research exports.

## Future crawler: SSRF requirements (documented only — NOT built)

The Phase 1+ crawler must, before any fetch:

1. Resolve the hostname and reject private/reserved ranges
   (RFC 1918, loopback, link-local 169.254/16 including the Cloudflare
   metadata range, CGNAT 100.64/10, ::1, fc00::/7, fe80::/10, 0.0.0.0/8,
   multicast, broadcast).
2. Re-verify the connected peer IP after redirects — every hop, not just the
   first URL; disable auto-redirect and validate each Location manually.
3. Allow only http/https on ports 80/443 (optionally 8080/8443); never file:,
   data:, gopher, etc.
4. Enforce response size caps and total-time budgets; stream-and-abort rather
   than buffering unbounded bodies.
5. Honor robots.txt and per-org crawl policy; never crawl authenticated
   session-scoped content with user credentials.
6. Run crawler fetches from a dedicated execution context so a compromised
   fetch cannot reach internal bindings; treat fetched content as untrusted
   input (never eval, sanitize before storage).
