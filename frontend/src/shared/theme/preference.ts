import {
  DEFAULT_THEME_ID,
  isThemeId,
  resolveThemeId,
  themeById,
} from './registry'
import type { ThemeId } from './registry'

/** Local preference only: the stored value is the theme ID, never CSS. */
export const THEME_STORAGE_KEY = 'actfb.theme'

export interface ThemeStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

/**
 * localStorage can be absent (SSR/tests) or throw on access (private mode,
 * blocked cookies). Every caller treats that as "no preference" and keeps the
 * default theme instead of failing to boot.
 */
export function getThemeStorage(): ThemeStorage | null {
  try {
    if (typeof window === 'undefined') return null
    return window.localStorage
  } catch {
    return null
  }
}

export function readStoredThemeId(
  storage: ThemeStorage | null = getThemeStorage(),
): ThemeId | null {
  if (!storage) return null
  try {
    const value = storage.getItem(THEME_STORAGE_KEY)
    return isThemeId(value) ? value : null
  } catch {
    return null
  }
}

export function writeStoredThemeId(
  id: ThemeId,
  storage: ThemeStorage | null = getThemeStorage(),
): void {
  if (!storage || !isThemeId(id)) return
  try {
    storage.setItem(THEME_STORAGE_KEY, id)
  } catch {
    // A read-only or full storage keeps the in-memory theme for this session.
  }
}

/**
 * Applies a validated theme ID to the document root. Invalid values resolve to
 * the default; no caller-supplied CSS is written anywhere.
 */
export function applyTheme(
  id: unknown,
  root?: HTMLElement | null,
): ThemeId {
  const themeId = resolveThemeId(id)
  const target =
    root ?? (typeof document !== 'undefined' ? document.documentElement : null)
  if (target) target.dataset.theme = themeId
  return themeId
}

/** Resolves the stored preference (or default) before the app mounts. */
export function initializeTheme(
  root?: HTMLElement | null,
  storage: ThemeStorage | null = getThemeStorage(),
): ThemeId {
  return applyTheme(readStoredThemeId(storage) ?? DEFAULT_THEME_ID, root)
}

export function themeColorScheme(id: ThemeId): 'dark' | 'light' {
  return themeById(id).colorScheme
}