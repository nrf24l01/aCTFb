import {
  DEFAULT_THEME_ID,
  THEMES,
  applyTheme,
  getThemeStorage,
  readStoredThemeId,
  resolveThemeId,
  themeById,
  writeStoredThemeId,
} from '@/shared/theme'
import type { ThemeId, ThemeStorage } from '@/shared/theme'

export interface ThemeOption {
  readonly id: ThemeId
  readonly label: string
  readonly colorScheme: 'dark' | 'light'
}

/** Registered themes only; labels and scheme come from the shared registry. */
export function themeOptions(): ThemeOption[] {
  return THEMES.map(({ id, label, colorScheme }) => ({ id, label, colorScheme }))
}

export function currentThemeId(storage: ThemeStorage | null = getThemeStorage()): ThemeId {
  return readStoredThemeId(storage) ?? DEFAULT_THEME_ID
}

/**
 * Applies and stores a validated theme ID. Unknown or hostile values resolve to
 * the default theme and are never written to storage or the DOM.
 */
export function selectTheme(
  id: unknown,
  storage: ThemeStorage | null = getThemeStorage(),
): ThemeId {
  const themeId = resolveThemeId(id)
  applyTheme(themeId)
  writeStoredThemeId(themeId, storage)
  return themeId
}

export function themeLabel(id: ThemeId): string {
  return themeById(id).label
}
