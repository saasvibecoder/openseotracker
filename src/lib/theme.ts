export type ThemePreference = 'light' | 'dark' | 'system';

export const THEME_STORAGE_KEY = 'openseotracker-theme';

export function isThemePreference(value: unknown): value is ThemePreference {
  return value === 'light' || value === 'dark' || value === 'system';
}

export function readStoredPreference(storage: {
  getItem(key: string): string | null;
}): ThemePreference {
  const raw = storage.getItem(THEME_STORAGE_KEY);
  return isThemePreference(raw) ? raw : 'system';
}

export function storePreference(
  storage: { setItem(key: string, value: string): void; removeItem(key: string): void },
  preference: ThemePreference,
): void {
  if (preference === 'system') storage.removeItem(THEME_STORAGE_KEY);
  else storage.setItem(THEME_STORAGE_KEY, preference);
}

/**
 * Resolves a preference to the theme that should be applied right now.
 * `system` follows the user's OS preference.
 */
export function resolveTheme(
  preference: ThemePreference,
  systemPrefersDark: boolean,
): 'light' | 'dark' {
  if (preference === 'system') return systemPrefersDark ? 'dark' : 'light';
  return preference;
}

/** Applies a resolved theme to a document root element. */
export function applyTheme(
  root: {
    classList: { toggle(name: string, force?: boolean): void };
    style: { colorScheme: string };
  },
  theme: 'light' | 'dark',
): void {
  root.classList.toggle('dark', theme === 'dark');
  root.style.colorScheme = theme;
}

/**
 * Inline script string evaluated in <head> before first paint so the page
 * never flashes the wrong theme. Kept in sync with the logic above.
 */
export const THEME_BOOT_SCRIPT = `(function(){try{var k='${THEME_STORAGE_KEY}';var p=localStorage.getItem(k);if(p!=='light'&&p!=='dark')p='system';var d=p==='dark'||(p==='system'&&window.matchMedia('(prefers-color-scheme: dark)').matches);var r=document.documentElement;r.classList.toggle('dark',d);r.style.colorScheme=d?'dark':'light';}catch(e){}})();`;
