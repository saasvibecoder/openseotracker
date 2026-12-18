# UI Components

## React primitives (`src/components/ui/`)

shadcn/ui-style, token-driven, no Radix dependency. Import from the barrel:

```tsx
import { Button, Card, Badge, Dialog } from '@/components/ui';
```

Every component consumes semantic tokens (`bg-card`, `text-foreground`, …) and therefore
supports light and dark themes automatically.

| Component                                          | Notes                                                                                                         |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `Button`                                           | Variants: `default`, `secondary`, `outline`, `ghost`, `destructive`, `link`; sizes `sm`/`default`/`lg`/`icon` |
| `Input`                                            | Invalid state via `invalid` prop → `aria-invalid` + destructive border                                        |
| `Select`                                           | Native `<select>` with chevron; keyboard accessible by default                                                |
| `Card` (+ Header/Title/Description/Content/Footer) | Main surface container                                                                                        |
| `Badge`                                            | Variants: `default`, `secondary`, `outline`, `success`, `warning`, `destructive`                              |
| `Table` (+ Header/Body/Row/Head/Cell/Caption)      | Horizontal scroll wrapper included                                                                            |
| `Dialog`                                           | Controlled; WAI-ARIA dialog pattern (Escape, overlay click, focus restore)                                    |
| `DropdownMenu` (+ Item/Label)                      | Trigger render-prop; Escape + outside click close                                                             |
| `Tabs`                                             | Arrow-key navigation, roving tabindex, labelled panels                                                        |
| `Tooltip`                                          | Hover + focus, `aria-describedby`, no portal                                                                  |
| `Separator`                                        | `role="separator"`, horizontal/vertical                                                                       |
| `Skeleton`                                         | Loading placeholder blocks                                                                                    |
| `Alert` (+ Title/Description)                      | Variants: `default`, `info`, `success`, `warning`, `destructive`                                              |

## Status states (`src/components/react/states.tsx`)

Shared across all feature modules — always use these instead of ad-hoc markup:

- `LoadingState({ label })` — spinner + `role="status"` live region.
- `EmptyState({ title, description, action })` — dashed card with optional action link.
- `ErrorState({ title, message, onRetry })` — destructive alert with optional retry.

## Dashboard chrome (`src/components/react/`)

| Component           | Purpose                                                             |
| ------------------- | ------------------------------------------------------------------- |
| `Sidebar`           | Main navigation, mobile drawer, hosts OrgSwitcher + ProjectSelector |
| `Header`            | Sticky app header: Breadcrumbs + ThemeToggle + UserMenu             |
| `Breadcrumbs`       | `nav aria-label="Breadcrumb"`                                       |
| `OrgSwitcher`       | Organization switcher (`?orgId=` navigation)                        |
| `ProjectSelector`   | Project switcher within the active organization                     |
| `UserMenu`          | Account menu with sign out                                          |
| `ThemeToggle`       | Light / dark / system selector                                      |
| `DashboardOverview` | Overview page island: real project count + usage quotas             |

## Astro primitives

- `src/components/ui/Button.astro`, `TextField.astro` — for Astro-rendered forms
  (login/register) that need no hydration.

## Marketing sections (`src/components/marketing/`)

`Header`, `Hero` (split layout with `DashboardPreview`), `Features`, `Workflow`,
`Pricing` (renders the real in-code `PLAN_CATALOG`), `Faq` (native `<details>`),
`Cta`, `Footer`, `DashboardPreview` (static demo, labeled "Demonstration data").

All marketing sections are Astro-rendered static markup; the only island is the
`ThemeToggle` (`client:load`).

## Adding a component

1. Build it from semantic tokens only — no hardcoded colors.
2. Verify keyboard access and both themes.
3. Export it from `src/components/ui/index.ts` if it is generic.
4. Document it in this file.
