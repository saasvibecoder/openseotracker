# Development

## Stack

Astro 7 (SSR, `@astrojs/cloudflare` on `@cloudflare/vite-plugin` — real
workerd in dev), React 19 islands, Tailwind 4, TypeScript (strict),
Drizzle ORM on D1, Vitest, Playwright, ESLint 10 + Prettier, pnpm 10.

## Setup

```bash
pnpm install
cp .dev.vars.example .dev.vars   # then fill SESSION_SECRET + ENCRYPTION_KEY
pnpm db:migrate:local            # create local D1 schema
pnpm dev                         # http://localhost:4321
```

Optionally add `DATAFORSEO_LOGIN` / `DATAFORSEO_PASSWORD` to `.dev.vars` to
enable live keyword research (Doc/DATAFORSEO.md). Without them the app runs
fully and research endpoints return a safe "provider not configured" error;
omit the keys entirely (or leave the values empty — both are accepted).

## E2e prerequisites

`pnpm e2e` auto-starts the dev server, so it needs the same setup as `pnpm dev`
(migrations applied, `.dev.vars` present). Chromium must be installed once per
machine: `pnpm exec playwright install chromium` (plus
`pnpm exec playwright install-deps chromium` on Linux CI/containers). A stale
dev server from before a `.dev.vars` change is reused by Playwright and will
fail with `EnvValidationError` — stop it first with
`pnpm exec astro dev stop`.

`pnpm dev` starts the Astro app AND an auxiliary jobs worker (devOnly) so the
queue round-trip works end-to-end locally. If port 4321 is taken the dev
server picks 4322 — stop the old one with `pnpm exec astro dev stop`.

## Scripts

| Script                         | What it does                                             |
| ------------------------------ | -------------------------------------------------------- |
| `pnpm dev`                     | Dev server (workerd + auxiliary jobs worker)             |
| `pnpm build`                   | Production build (Cloudflare output)                     |
| `pnpm typecheck`               | `tsc --noEmit`                                           |
| `pnpm check`                   | `astro check`                                            |
| `pnpm lint` / `lint:fix`       | ESLint (flat config, `eslint.config.mjs`)                |
| `pnpm format` / `format:check` | Prettier                                                 |
| `pnpm test`                    | Vitest unit + integration                                |
| `pnpm e2e`                     | Playwright against the real dev server (auto-starts one) |
| `pnpm db:generate`             | Drizzle migration from schema changes                    |
| `pnpm db:migrate:local`        | Apply migrations to local D1                             |

## Test layout

- `tests/unit/providers/**` — DataForSEO adapter with mocked HTTP (no credentials needed).
- `tests/unit/**` — pure logic (cache TTL, queue producer, storage keys, rate limiter).
- `tests/integration/**` — real D1 via a node:sqlite adapter + SQL seed helper
  (`tests/helpers/`); auth flows, org/project management, the 10 cross-tenant
  isolation scenarios, job lifecycle, shared-service proofs, Phase 2 keyword
  research, Phase 3 rank tracking (checks, scheduling, alerts, exports), and
  Phase 4 competitor analysis (discovery, comparison, gap, historical,
  exports, queue idempotency).
  research, Phase 3 rank tracking (checks, scheduling, alerts, exports), the
  Phase 5 site-audit pipeline (crawl/analyze/aggregate on a fake fetcher,
  tamper-proof payloads, resume/cancel, exports, tenant isolation), and Phase 6
  backlink analysis (runs, idempotency, records, alerts, exports, isolation) —
  see `tests/integration/backlinks.test.ts` — and Phase 7 AI integration
  (providers with encrypted keys, AI visibility runs/scheduling, assistant tool
  loop, MCP tokens and JSON-RPC) — see `tests/integration/ai.test.ts` — and
  Phase 8 billing/usage (subscription lifecycle, signed webhook fixtures,
  idempotent events, quota reserve/commit/release, concurrent hard limits) —
  see `tests/integration/billing.test.ts`.
- `tests/e2e/**` — Playwright: registration, login, protected routes, 404,
  island hydration (menu open/close), sign-out, project CRUD, org switcher,
  theme persistence (light/dark across reloads), mobile drawer navigation.
- `tests/unit/design-system.test.ts` — design tokens: `cn()` merging, theme
  preference storage/resolution, and the pre-paint boot script contract.
- Site-audit crawler security and sitemap/HTML parsing have dedicated unit
  suites: `tests/unit/site-audit-security.test.ts`,
  `tests/unit/site-audit-sitemap-html.test.ts`.

Vitest covers `tests/unit` + `tests/integration` only; Playwright runs only
`tests/e2e` (`playwright.config.ts`).

## Conventions

- Env access: `import { env } from 'cloudflare:workers'` via `src/lib/runtime.ts`.
  Never `Astro.locals.runtime`.
- All services come from `buildServices()` in `src/server/composition.ts` —
  the composition root. Do not instantiate repositories elsewhere.
- New API route: contract → handler → router entry (Doc/API-CONVENTIONS.md).
- New job type: executor registered in the composition root
  (Doc/BACKGROUND-JOBS.md).
- Time: use `src/db/clock.ts`, not `Date.now()` in domain logic.
- Imports use the `@/` alias (→ `src/`).
- UI: use semantic token utilities (`bg-card`, `text-muted-foreground`, …), never
  hardcoded colors — see Doc/DESIGN-SYSTEM.md, Doc/UI-COMPONENTS.md, Doc/THEMING.md.
- Security-sensitive changes must update Doc/SECURITY.md.
