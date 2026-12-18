import { useCallback } from 'react';
import {
  applyTheme,
  readStoredPreference,
  resolveTheme,
  storePreference,
  type ThemePreference,
} from '@/lib/theme';
import { DropdownMenu, DropdownMenuItem, DropdownMenuLabel } from '@/components/ui/dropdown-menu';
import { cn } from '@/lib/cn';

function currentSystemDark(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-color-scheme: dark)').matches
    : false;
}

function apply(preference: ThemePreference) {
  applyTheme(document.documentElement, resolveTheme(preference, currentSystemDark()));
}

const CHOICES: ThemePreference[] = ['light', 'dark', 'system'];

/**
 * Rendered only while the menu is open (client-side), so reading the stored
 * preference here is hydration-safe.
 */
function ThemeMenuItems({ onChoose }: { onChoose: (choice: ThemePreference) => void }) {
  const active = readStoredPreference(localStorage);
  return (
    <>
      <DropdownMenuLabel>Theme</DropdownMenuLabel>
      {CHOICES.map((choice) => (
        <DropdownMenuItem
          key={choice}
          onClick={() => onChoose(choice)}
          aria-pressed={active === choice}
          className={cn(active === choice && 'bg-accent font-medium text-accent-foreground')}
        >
          {choice.charAt(0).toUpperCase() + choice.slice(1)}
        </DropdownMenuItem>
      ))}
    </>
  );
}

/**
 * Theme toggle: light, dark and system. The icon is driven purely by CSS
 * `dark:` variants of the `<html>` class, so it always reflects the applied
 * theme without hydration state. The initial theme is applied pre-paint by
 * the boot script in BaseLayout; while set to "system" the boot script and
 * this control follow the OS preference.
 */
export default function ThemeToggle({ className }: { className?: string }) {
  const choose = useCallback((next: ThemePreference) => {
    storePreference(localStorage, next);
    apply(next);
  }, []);

  return (
    <div className={cn('relative', className)}>
      <DropdownMenu
        align="right"
        trigger={({ open, toggle }) => (
          <button
            type="button"
            onClick={toggle}
            aria-haspopup="menu"
            aria-expanded={open}
            aria-label="Change theme"
            className="inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-md border border-border bg-card text-foreground transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          >
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              aria-hidden="true"
              className="hidden dark:block"
            >
              <path
                d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8Z"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinejoin="round"
              />
            </svg>
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              aria-hidden="true"
              className="dark:hidden"
            >
              <circle cx="12" cy="12" r="4" stroke="currentColor" strokeWidth="1.5" />
              <path
                d="M12 2v2m0 16v2M4.9 4.9l1.4 1.4m11.4 11.4 1.4 1.4M2 12h2m16 0h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
              />
            </svg>
          </button>
        )}
      >
        <ThemeMenuItems onChoose={choose} />
      </DropdownMenu>
    </div>
  );
}
