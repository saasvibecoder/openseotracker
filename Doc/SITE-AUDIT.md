# Site Audit (Technical SEO)

Phase 5 module: crawl a website on Cloudflare infrastructure, store page
observations in D1, detect technical SEO issues, and generate reports/exports.
Integrates with the existing Phase 0–4 architecture: same auth/authorization,
same org/project scoping, same job system (Queues + `jobs` table), same R2
storage adapter, same API conventions. No Workflows binding exists in this
project, so the audit lifecycle is orchestrated with queued, idempotency-keyed
stage jobs — each stage is resumable and safe to re-run.

## Architecture

```
SiteAuditRunService.start()
   └► audit.initialize      validate config, mark run running
        └► audit.discover    robots.txt + sitemap discovery (records site_audit_sitemaps)
             └► audit.frontier  create site_audit_pages rows for discovered URLs
                  └► audit.crawl-page*     one job per page (bounded fan-out)
                       ├─ fetch (security-validated, manual redirects, size/time caps)
                       ├─ persist observation + extracted links
                       └─ dispatch audit.analyze-page + audit.crawl-page for children
                            └► audit.analyze-page*   per-page issue detectors
                                 └► audit.check-links  verify link targets
                                      └► audit.aggregate  cross-page detectors + counters → completed
                                           └► audit.generate-report  CSV/JSON/PDF artifacts → R2
```

- Executors live in `src/server/application/site-audit-jobs.ts`, registered by
  `registerSiteAuditExecutors` in `src/server/composition.ts`. Job types are
  listed in `SITE_AUDIT_JOB_TYPES` (`src/server/application/site-audit-service.ts`).
- Every executor takes org/project from the **job row**, never from the queue
  payload — a tampered payload cannot crawl for another tenant.
- Progress is persisted after every stage; `site_audit.resume` (cron) re-kicks
  stalled runs with fresh idempotency keys, so interrupted audits recover.
- All dispatches use idempotency keys (`audit:<stage>:<runId>[:<pageId>]`);
  duplicate queue deliveries are acked without re-running.

## Crawler security (SSRF)

`CrawlerSecurityService` (`src/server/domain/crawler-security.ts`) validates
every URL before every outbound request, including every redirect hop:

- Only `http`/`https`; credentials in URLs rejected; port must be 80, 443, 8080 or 8443.
- Hosts are resolved with an injected DNS resolver and classified (IPv4 and
  IPv6, including hex-mapped forms): loopback, private, link-local, multicast,
  reserved, unspecified addresses and cloud-metadata endpoints are rejected.
- Internationalized domains are normalized (IDN → punycode via URL parsing).
- Redirects are never followed automatically: the crawler fetches with
  `redirect: 'manual'` and each `Location` hop is re-validated, with a
  maximum redirect depth and loop detection.
- `robots.txt` parsing (longest-match `Allow`/`Disallow` per user-agent group)
  lives here too; it is a crawl-politeness mechanism, **not** an SSRF control.

**Known limitation (documented, not hidden):** the DNS check happens before
the fetch, and Cloudflare Workers provide no egress hook that pins the
connection to the validated IP. A hostile DNS server answering differently on
the second resolution (DNS rebinding) is therefore _mitigated but not fully
eliminated_. Do not point the crawler at untrusted, attacker-controlled
domains in production until an egress control exists. The spec explicitly
forbids claiming complete SSRF protection without this.

Crawl boundaries (enforced): crawl limit (max 1000 pages), max depth (max 10),
max response size (3 MB), request timeout, per-domain request delay,
same-origin scope with optional subdomains, path include/exclude globs,
per-run idempotency. The crawler never executes JavaScript, submits forms, or
authenticates against target sites; non-HTML responses never enter the HTML
analysis pipeline.

## Sitemap discovery

`SitemapDiscoveryService` (`src/server/infrastructure/crawler/sitemap.ts`)
discovers URLs from `/robots.txt` `Sitemap:` directives, `/sitemap.xml`,
`/sitemap_index.xml` and user-provided URLs; supports XML sitemaps, sitemap
indexes (bounded nesting), and gzip-compressed sitemaps. Protections: XXE /
entity declarations rejected, size and nesting bounds, loop detection, and
every URL is re-validated and filtered to the crawl origin. Per-sitemap
status, discovered/valid counts and errors are stored in `site_audit_sitemaps`.

## URL normalization and deduplication

`normalizeAuditUrl` (`src/server/domain/site-audit.ts`): lowercases scheme and
host, strips default ports, drops fragment and configured tracking parameters,
sorts query parameters. Deterministic normalization is the dedup key for
frontier pages; canonical URLs are recorded but do **not** silently merge
pages.

## Issue detection

Per-page detectors run in `analyzePage`
(`src/server/infrastructure/crawler/html.ts`) on a tolerant, dependency-free
HTML scanner; cross-page detectors (duplicate titles/descriptions/content,
orphans, few internal links) run in `audit.aggregate`. Every issue gets a
stable `fingerprint` (SHA-256 of type + normalized URL) so recurring issues
are recognized across runs without merging unrelated pages. Thresholds are
documented heuristics (`AUDIT_THRESHOLDS`: title 60, description 160,
low word count 50, slow 2 s, large page 500 KB) — not official Google rules.

Severity is a fixed, documented mapping (`ISSUE_SEVERITY`), not AI judgment.
Highlights: `server_error_5xx`, `redirect_loop` → critical; `client_error_4xx`,
`noindex_page`, `broken_internal_link`, `canonical_cross_domain`,
`canonical_inaccessible`, `empty_page` → high; most metadata/heading issues →
medium; minor items (`long_title`, `broken_external_link`, `orphan_page`, …)
→ low. Categories: `indexing`, `metadata`, `headings`, `content`, `links`,
`images`, `performance`. Low word count is a _signal_, never a quality verdict.

Issue lifecycle: `open` → `resolved` / `ignored`, reopen supported, with
`first_detected_at` / `last_detected_at` preserved. Run-to-run comparison is
available through `GET /api/site-audits/:id/history`.

## Database

Seven tables (migration `0004_stiff_marvex.sql`), all org/project-scoped with
cascading deletes and audit-scoped indexes:

| Table                 | Purpose                                                            |
| --------------------- | ------------------------------------------------------------------ |
| `site_audit_configs`  | crawl settings (target, limits, robots, sitemap, paths, frequency) |
| `site_audit_runs`     | one execution: status, counters, severity totals, duration         |
| `site_audit_pages`    | immutable per-URL crawl observations                               |
| `site_audit_issues`   | detected issues + status + fingerprint                             |
| `site_audit_links`    | discovered link graph (source → destination, status)               |
| `site_audit_sitemaps` | sitemap discovery results                                          |
| `site_audit_reports`  | generated artifacts (storage key, size, format)                    |

Page observations are append-only per run; large report artifacts go to R2
under `org/<orgId>/project/<projectId>/site-audit-exports/<id>.<ext>`, never D1.

## Background processing

Uses the existing job system exclusively (Doc/BACKGROUND-JOBS.md): 8 job types
(`audit.initialize|discover|frontier|crawl-page|analyze-page|check-links|aggregate|generate-report`),
bounded retries, transient vs permanent failure distinction, and the
`site_audit.resume` cron task (jobs worker) for recovery. Cancellation sets the
run to `cancelled`; in-flight stage jobs observe the status and stop early.

## API

All routes require auth + org membership + project role (mutations: member+;
viewer is read-only). 16 routes under `/api/site-audits/*`:

```
POST/GET   /api/site-audits/configs              create / list configs
GET/PATCH/DELETE /api/site-audits/configs/:id    config detail / update / delete
POST       /api/site-audits/configs/:id/runs     start a run
POST       /api/site-audits/:id/run              alias: start run
POST       /api/site-audits/:id/cancel           cancel a running audit
GET        /api/site-audits/:id/status           progress + counters
GET        /api/site-audits/:id/pages            crawled pages (filter/sort/paginate)
GET        /api/site-audits/:id/issues           issues (severity/category/status filters)
GET        /api/site-audits/:id/links            link graph
GET        /api/site-audits/:id/sitemaps         sitemap results
GET        /api/site-audits/:id/overview         analytics
GET        /api/site-audits/:id/history          run-to-run comparison
PATCH      /api/site-audits/issues/:issueId      resolve / ignore / reopen + notes
POST       /api/site-audits/:id/export           generate CSV/JSON/PDF export
GET        /api/site-audits/exports/:id          authorized download (D1-backed or R2)
```

Zod-validated input, consistent `{ data }` / `{ error }` envelopes, no internal
infrastructure details in responses.

## Dashboard

`src/components/react/SiteAudit.tsx` (7 tabs: Overview, Configurations, Pages,
Issues, Links, Sitemaps, History) mounted at `/dashboard/site-audit`,
following the existing design system (states components, `apiFetch`,
server-rendered shell, client-side data loading).

## Testing

- `tests/unit/site-audit-security.test.ts` — SSRF cases (localhost, private
  IPs v4/v6, metadata endpoints, redirect hops, ports, credentials, robots
  parsing) against controlled fixtures.
- `tests/unit/site-audit-sitemap-html.test.ts` — sitemap/index/gzip parsing,
  XXE rejection, HTML extraction and per-page detectors.
- `tests/integration/site-audit.test.ts` — full pipeline on a fake fetcher,
  robots honored, tampered payload rejected, duplicate delivery, cancellation,
  resume, exports, cross-tenant denies, viewer restrictions.
- `tests/e2e/app.spec.ts` — Playwright against the dev server.

Live crawling of real public websites is **not verified** in this environment
(no unrestricted external network); all crawl tests run against controlled
local fixtures.

## Known limitations

- DNS rebinding: mitigated (validation + per-hop checks) but not fully
  eliminable without an egress control (see Crawler security).
- PDF reports use a minimal built-in writer (Helvetica text only).
- No Core Web Vitals: only measurable HTML-level indicators are collected.
- Crawl limit is 1000 pages per audit (bounded fan-out); larger sites need
  path-scoped configs.
