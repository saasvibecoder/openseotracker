# Accessibility

Target: WCAG 2.1 AA. Enforced through linting (`eslint-plugin-jsx-a11y`), semantic
markup, and Playwright role-based tests.

## What is implemented

### Landmarks & structure

- One `<h1>` per page; headings never skipped for styling.
- `<header>`, `<nav aria-label>` ("Main navigation", "Breadcrumb"), `<main>`, `<footer>`
  landmarks on both marketing and dashboard layouts.
- Lists rendered as `<ol>/<ul>`, tables with real `<th>` headers.

### Interactive components (WAI-ARIA patterns)

| Component               | Pattern                                                                                            |
| ----------------------- | -------------------------------------------------------------------------------------------------- |
| Dialog                  | `role="dialog"`, `aria-modal`, labelled title, Escape/overlay close, focus in + restore            |
| DropdownMenu / UserMenu | Trigger `aria-haspopup="menu"` + `aria-expanded`, `role="menu"/"menuitem"`, Escape + outside click |
| Selectors (Org/Project) | `aria-haspopup="listbox"`, `role="option"`, `aria-selected`                                        |
| Tabs                    | `role="tablist/tab/tabpanel"`, `aria-selected`, `aria-controls`, arrow/Home/End keys               |
| Tooltip                 | Shown on hover **and** keyboard focus, linked via `aria-describedby`                               |
| Usage bars              | `role="progressbar"` with `aria-valuenow/min/max` and label                                        |
| Live regions            | `LoadingState` uses `role="status"` + `aria-live="polite"`; errors use `role="alert"`              |
| Current page            | Sidebar links set `aria-current="page"`                                                            |

### Forms

- Every control has a programmatically associated `<label>` (`FormField` wrapper).
- Validation errors are rendered as text with `role="alert"` and wired via
  `aria-invalid`.

### Color & contrast

- Semantic tokens keep body text ≥ AA contrast in light and dark themes.
- Color is never the only signal: quota exhaustion and errors include text and icons.

### Keyboard

- All interactions are reachable by Tab; menus/dialog close with Escape.
- Focus visibility: `focus-visible:ring-2 focus-visible:ring-ring` on all primitives.
- Tabs implement roving tabindex with arrow keys.

### Screen-reader-specific rules

- Decorative SVGs are `aria-hidden="true"`.
- Icon-only buttons carry explicit `aria-label`s ("Change theme", "Open navigation",
  "Account menu for …").

## Verification

- `pnpm lint` runs `eslint-plugin-jsx-a11y` with zero warnings allowed.
- E2E tests drive the UI exclusively through roles/labels
  (`getByRole`, `getByLabel`) — anything unlabelled is untestable and therefore not
  shippable.

## Known gaps

- No automated axe-core audit is wired into CI yet.
- Skip-to-content link is not implemented.
- `details/summary` FAQ accordions are accessible but do not animate; fine at current
  scope.
