# Theming

## Model

Class-based theming. The `<html>` element carries a `dark` class; semantic CSS
variables are redefined under `.dark` in `src/styles/global.css`. Tailwind's `dark:`
variant is wired to the same class via:

```css
@custom-variant dark (&:where(.dark, .dark *));
```

Three preferences are supported: `light`, `dark`, `system` (follows the OS
`prefers-color-scheme`, live, while set to system).

## Pre-paint application

`BaseLayout.astro` inlines a tiny boot script (from `src/lib/theme.ts`) in `<head>`
that runs **before first paint**:

1. Reads `localStorage['openseotracker-theme']` (`light`/`dark`, anything else = system).
2. Resolves system preference with `matchMedia('(prefers-color-scheme: dark)')`.
3. Toggles the `dark` class and sets `style.colorScheme` on `<html>`.

This prevents any flash of the wrong theme. The script is wrapped in try/catch and
fails safe to light.

## Persistence

- `light` / `dark` are stored in localStorage under `openseotracker-theme`.
- `system` **removes** the key so future OS changes are followed.

The logic lives in `src/lib/theme.ts` (`readStoredPreference`, `storePreference`,
`resolveTheme`, `applyTheme`) and is unit-tested in
`tests/unit/design-system.test.ts`.

## React side

`ThemeToggle` (in both the marketing header and the dashboard header):

- The sun/moon icon is selected purely by CSS (`hidden dark:block` / `dark:hidden`), so
  it always reflects the applied theme **without hydration state** and without a flash.
- Choosing an option stores the preference and applies it immediately.
- The active option inside the open menu is read from localStorage at render time —
  the menu only exists client-side after user interaction, so this is hydration-safe.

Because components style themselves with semantic variables, **no React code reacts to
theme changes explicitly** — the browser repaints when `.dark` flips.

## Sharing across layouts

`PublicLayout`, `AuthLayout`, and `AppLayout` all render through `BaseLayout`, which
owns the boot script, the global stylesheet import, and the themed `<body>` classes.
There is exactly one theme system for the whole site — no separate marketing/dashboard
palettes.

## Server rendering

The server never renders theme-dependent classes; SSR markup is theme-neutral and the
boot script applies the theme before paint. `color-scheme` is set on `<html>` so form
controls and scrollbars match.
