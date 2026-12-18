import { describe, expect, it } from 'vitest';
import { cn } from '@/lib/cn';
import {
  THEME_BOOT_SCRIPT,
  THEME_STORAGE_KEY,
  applyTheme,
  isThemePreference,
  readStoredPreference,
  resolveTheme,
  storePreference,
} from '@/lib/theme';

function fakeStorage(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
    removeItem: (key: string) => void map.delete(key),
  };
}

describe('cn', () => {
  it('joins conditional classes', () => {
    const hidden = false;
    expect(cn('a', hidden && 'b', 'c')).toBe('a c');
  });

  it('deduplicates conflicting tailwind utilities, keeping the last', () => {
    expect(cn('px-2', 'px-4')).toBe('px-4');
    expect(cn('bg-white', 'bg-card')).toBe('bg-card');
  });
});

describe('theme preferences', () => {
  it('accepts only known preferences', () => {
    expect(isThemePreference('dark')).toBe(true);
    expect(isThemePreference('light')).toBe(true);
    expect(isThemePreference('system')).toBe(true);
    expect(isThemePreference('blue')).toBe(false);
    expect(isThemePreference(null)).toBe(false);
  });

  it('falls back to system when nothing (or junk) is stored', () => {
    expect(readStoredPreference(fakeStorage())).toBe('system');
    expect(readStoredPreference(fakeStorage({ [THEME_STORAGE_KEY]: 'dark' }))).toBe('dark');
    expect(readStoredPreference(fakeStorage({ [THEME_STORAGE_KEY]: 'junk' }))).toBe('system');
  });

  it('stores light/dark but clears the key for system', () => {
    const storage = fakeStorage();
    storePreference(storage, 'dark');
    expect(storage.getItem(THEME_STORAGE_KEY)).toBe('dark');
    storePreference(storage, 'system');
    expect(storage.getItem(THEME_STORAGE_KEY)).toBeNull();
  });

  it('resolves system against the OS preference', () => {
    expect(resolveTheme('system', true)).toBe('dark');
    expect(resolveTheme('system', false)).toBe('light');
    expect(resolveTheme('dark', false)).toBe('dark');
    expect(resolveTheme('light', true)).toBe('light');
  });

  it('applies the resolved theme to the document root', () => {
    const classes = new Set<string>();
    const root = {
      classList: {
        toggle: (name: string, force?: boolean) => {
          if (force) classes.add(name);
          else classes.delete(name);
        },
      },
      style: { colorScheme: '' },
    };
    applyTheme(root, 'dark');
    expect(classes.has('dark')).toBe(true);
    expect(root.style.colorScheme).toBe('dark');
    applyTheme(root, 'light');
    expect(classes.has('dark')).toBe(false);
    expect(root.style.colorScheme).toBe('light');
  });

  it('boot script applies the stored theme before paint', () => {
    expect(THEME_BOOT_SCRIPT).toContain(THEME_STORAGE_KEY);
    expect(THEME_BOOT_SCRIPT).toContain("matchMedia('(prefers-color-scheme: dark)')");
    expect(THEME_BOOT_SCRIPT).toContain("classList.toggle('dark'");
  });
});
