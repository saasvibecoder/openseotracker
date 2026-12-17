# OpenSeoTracker

Open source SEO tracking platform.

## Stack

- Astro 7 (server output) + React 19 + Tailwind CSS 4 + TypeScript (strict)
- Cloudflare Workers (D1, KV, R2, Queues, Workflows, Cron)
- Drizzle ORM + Zod

## Development

```sh
pnpm install
cp .dev.vars.example .dev.vars
pnpm dev
```

See `docs/` for architecture and conventions (added in Phase 0).
