/**
 * Theme registry metadata only.
 *
 * The actual token values live in `src/style.css`, keyed by `data-theme`. This
 * registry deliberately carries no CSS: preference storage and URL/query input
 * can only ever select a validated ID, never inject styles.
 */
export type ThemeColorScheme = 'dark' | 'light'

export interface ThemeDefinition {
  readonly id: string
  readonly label: string
  readonly colorScheme: ThemeColorScheme
  /** The single app stylesheet that owns every theme token block. */
  readonly stylesheet: string
}

export const THEMES = [
  {
    id: 'industrial',
    label: 'Industrial',
    colorScheme: 'dark',
    stylesheet: '@/style.css',
  },
  {
    id: 'graphite',
    label: 'Graphite',
    colorScheme: 'dark',
    stylesheet: '@/style.css',
  },
] as const satisfies readonly ThemeDefinition[]

export type ThemeId = (typeof THEMES)[number]['id']

export const DEFAULT_THEME_ID: ThemeId = 'industrial'

const THEME_IDS: ReadonlySet<string> = new Set(THEMES.map((theme) => theme.id))

/** Type guard for untrusted values: unknown IDs never reach the DOM or storage. */
export function isThemeId(value: unknown): value is ThemeId {
  return typeof value === 'string' && THEME_IDS.has(value)
}

export function resolveThemeId(value: unknown): ThemeId {
  return isThemeId(value) ? value : DEFAULT_THEME_ID
}

export function themeById(id: ThemeId): ThemeDefinition {
  const theme = THEMES.find((entry) => entry.id === id)
  if (!theme) throw new Error(`Unknown theme: ${id}`)
  return theme
}