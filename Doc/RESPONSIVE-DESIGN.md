# Responsive Design

## Breakpoints

Tailwind defaults (tokens are not customized): `sm` 640px, `md` 768px, `lg` 1024px,
`xl` 1280px. The design targets three tiers:

| Tier            | Layout                                                                                                                                                               |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `< md` (mobile) | Sidebar becomes an overlay drawer ("Open navigation" button); marketing nav links hidden behind spacing; hero stacks vertically; metric grids collapse to one column |
| `md – lg`       | Two-column hero; two-column feature/pricing grids                                                                                                                    |
| `≥ lg`          | Full grids (3–4 columns); sidebar persistent                                                                                                                         |

## Key patterns

- **Dashboard shell**: `Sidebar` is `fixed` on mobile with a translate transition and
  `md:static md:translate-x-0` on desktop; the overlay is `md:hidden`.
- **Header**: user name text hidden below `sm`; breadcrumbs wrap.
- **Tables**: wrapped in an `overflow-x-auto` container (`Table` primitive) instead of
  squeezing columns.
- **Marketing hero**: `grid md:grid-cols-2` — copy left, dashboard preview right,
  stacked on mobile with the preview after the CTAs.
- **Type scale**: hero steps `text-4xl` → `sm:text-5xl`; no fixed pixel font sizes.

## Testing

- `tests/e2e/app.spec.ts` includes a mobile-viewport test (390×844) that opens the
  drawer navigation after registration.
- Manual check: 320px (smallest supported), 390px, 768px, 1280px, 1920px in both
  themes.

## Rules

- Never introduce horizontal page scroll at ≥ 320px.
- Touch targets ≥ 40px on mobile controls (drawer toggle, menu buttons).
- Prefer grid/flex reflow over hiding content, except for secondary nav links on
  small marketing screens.
