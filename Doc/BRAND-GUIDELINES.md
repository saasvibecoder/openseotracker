# Brand Guidelines

## Brand name

OpenSeoTracker — always written as one word with capitalized `S` and `T`.

## Logo / wordmark

Text wordmark: bold, tight tracking, in `text-primary` (brand-600 light /
brand-400 dark). No image logo exists yet; do not introduce one without updating this
document.

## Color palette

The brand palette is defined once in `src/styles/global.css` as oklch values.

| Token                     | Light usage                                         | Dark usage                                 |
| ------------------------- | --------------------------------------------------- | ------------------------------------------ |
| `brand-600` / `brand-400` | Primary actions, links, active states (`--primary`) | Same roles (`--primary` maps to brand-400) |
| `brand-50` / `accent`     | Subtle emphasis surfaces                            | `accent` (dark mix)                        |
| `success`                 | Positive deltas, confirmations                      | Same                                       |
| `warning`                 | Quota warnings (70/90%), degraded states            | Same                                       |
| `destructive`             | Errors, destructive actions, exhausted quotas       | Same                                       |

### Accessibility floor

- Body text: `foreground` on `background` — exceeds WCAG AA in both themes.
- `muted-foreground` on `background`/`card` — meets AA (≥ 4.5:1) for body-size text.
- Never place `muted-foreground/60` (disabled states) on anything other than large or
  explicitly disabled content.

## Typography

System font stack (`--font-sans`) — no webfont download, keeping edge rendering fast:

```
ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif
```

Scale (Tailwind defaults):

- Page title: `text-2xl font-bold tracking-tight`
- Section title (marketing): `text-3xl font-bold tracking-tight`
- Hero (marketing): `text-4xl sm:text-5xl font-bold tracking-tight`
- Card title: `text-base/lg font-semibold`
- Body: `text-sm` (dashboard) / `text-lg` (marketing lead)
- Meta/captions: `text-xs text-muted-foreground`

Monospace (`--font-mono`) is reserved for identifiers, URLs, and code.

## Voice

- Direct and factual. No invented customer counts, testimonials, or performance claims.
- Demonstration data in previews must be visibly labeled "Demonstration data".
- Do not state that heuristics (e.g., title length, word count) are official search
  engine ranking rules.

## Iconography

Inline SVG, `stroke="currentColor"`, 1.5 stroke width, 16–18px inside UI controls,
aria-hidden when decorative. No icon font or icon dependency.
