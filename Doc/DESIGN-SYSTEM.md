# Design System

OpenSeoTracker's design system is a single, shared token layer consumed by both the
public marketing website (Astro-rendered) and the dashboard (React islands).

## Foundation

- **Tailwind CSS v4** (CSS-first configuration in `src/styles/global.css`) — no
  `tailwind.config` file; all tokens live in `@theme` / `:root` CSS variables.
- **shadcn/ui patterns** — React primitives under `src/components/ui/` follow the
  shadcn component conventions (`cva` variants, `cn()` merge, semantic CSS variable
  colors, copy-in source rather than a component library).
- **AstroWind-adapted marketing sections** under `src/components/marketing/`.

### AstroWind compatibility note

The current AstroWind template (main branch) targets Astro 7 + Tailwind 4 — the same
majors as this repository — so it is version-compatible in principle. However it is a
private template repository (not an npm library) that ships its own `astrowind:config`,
widget system, icon pipeline (`astro-icon` + iconify), and static-output assumptions
(sitemap, partytown, MDX). Grafting it wholesale would duplicate component libraries and
overwrite working configurations. Per the task constraints, we **adapted its section
patterns** (Header, split Hero, Features, Workflow, Pricing, FAQ, CTA, Footer) into
lightweight, dependency-free Astro components styled with the shared tokens instead.

### shadcn/ui installation note

We adopted the shadcn/ui _architecture_ (token-driven components, `cva`, `cn()`,
copy-in sources under `src/components/ui/`) rather than running the CLI, which assumes
its own `components.json`/alias scaffolding. Dependencies added are exactly the three
standard shadcn utilities: `class-variance-authority`, `clsx`, `tailwind-merge`.
Interactive primitives (Dialog, DropdownMenu, Tabs, Tooltip) implement the WAI-ARIA
patterns directly instead of pulling Radix, keeping the dependency surface minimal.

## Token layers

1. **Brand palette** (`@theme`): `--color-brand-50…900` in oklch. Static across themes;
   used for the primary color and marketing accents.
2. **Semantic tokens** (`:root` and `.dark`): `background`, `foreground`, `card`,
   `popover`, `primary`, `secondary`, `muted`, `accent`, `destructive`, `success`,
   `warning`, `border`, `input`, `ring` — shadcn naming.
3. **Utility mapping** (`@theme inline`): exposes semantic tokens as Tailwind utilities
   (`bg-background`, `text-foreground`, `border-border`, `bg-primary`, …).

## Rules

- Components and pages must use **semantic utilities only** (`bg-card`,
  `text-muted-foreground`, `border-border`, …). Hardcoded grays (`neutral-*`) and
  direct brand colors in feature code are not allowed; `brand-*` is reserved for the
  palette definitions and token wiring.
- Light **and** dark appearance are both first-class: any new component must be checked
  in both themes.
- One radius/shadow scale: `--radius` plus `--shadow-card` / `--shadow-overlay`.

## Where things live

| Path                                                | Purpose                                                |
| --------------------------------------------------- | ------------------------------------------------------ |
| `src/styles/global.css`                             | All tokens, dark-mode variant, base styles             |
| `src/lib/theme.ts`                                  | Theme preference logic + pre-paint boot script         |
| `src/lib/cn.ts`                                     | `cn()` class merger                                    |
| `src/components/ui/`                                | shadcn-style React primitives (see `UI-COMPONENTS.md`) |
| `src/components/ui/Button.astro`, `TextField.astro` | Astro-side form primitives                             |
| `src/components/marketing/`                         | Public website sections                                |
| `src/components/react/`                             | Dashboard islands (chrome + feature modules)           |
